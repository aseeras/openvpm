#!/bin/bash
# Keeps the ZenPaws server's Ubuntu security patches applied without anyone
# having to log in, and emails a short monthly summary.
#
#   sudo bash enable-security-updates.sh                    # nightly security updates (recommended)
#   sudo bash enable-security-updates.sh --monthly          # only on the first Sunday of each month
#   sudo bash enable-security-updates.sh --email a@b.com    # who gets the monthly summary
#   sudo bash enable-security-updates.sh --report-now       # send the summary right away (test)
#   sudo bash enable-security-updates.sh --off              # stop automatic updates and the summary
#
# What it sets up (times are US Eastern, converted to the server's clock):
#   1:00 AM  refresh the package lists
#   2:00 AM  install Ubuntu *security* updates only (unattended-upgrades).
#            Most updates need no restart. If a shared library such as OpenSSL
#            changes, the services using it restart for a few seconds.
#   3:30 AM  reboot, only if an update (usually the kernel) needs one. The app
#            and Caddy start again by themselves; the CRM is down about a minute.
#   1st of the month, 8:00 AM: email what was installed in the last month,
#            what is still waiting, whether a reboot is pending, and app health.
#
# Only Ubuntu's security channel is used. Node, Caddy and the app itself are
# not touched; the app still updates with `sudo zenpaws-update`.
# Safe to re-run; re-running replaces the previous settings.
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "run with sudo"; exit 1; }
[ -f /etc/openvpm.env ] || { echo "This is not the ZenPaws OpenVPM server (no /etc/openvpm.env). Open Lightsail > zenpaws-vpm > Connect using SSH and run it there."; exit 1; }

CONF_DIR=/etc/zenpaws
CONF=$CONF_DIR/security-updates.conf
MODE=nightly
EMAIL=""
REPORT_NOW=0
OFF=0
while [ $# -gt 0 ]; do
  case "$1" in
    --monthly) MODE=monthly ;;
    --nightly) MODE=nightly ;;
    --email) shift; EMAIL="${1:-}" ;;
    --report-now) REPORT_NOW=1 ;;
    --off) OFF=1 ;;
    *) echo "Unknown option: $1"; exit 1 ;;
  esac
  shift
done

APT_CONF=/etc/apt/apt.conf.d/52zenpaws-security-updates
AUTO_CONF=/etc/apt/apt.conf.d/20auto-upgrades
TIMER_DROPINS=(/etc/systemd/system/apt-daily.timer.d/zenpaws.conf /etc/systemd/system/apt-daily-upgrade.timer.d/zenpaws.conf)

if [ "$OFF" = 1 ]; then
  rm -f "$APT_CONF" "${TIMER_DROPINS[@]}"
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "0";\n' > "$AUTO_CONF"
  systemctl disable --now zenpaws-security-report.timer >/dev/null 2>&1 || true
  rm -f /etc/systemd/system/zenpaws-security-report.{service,timer}
  systemctl daemon-reload
  echo "Automatic security updates and the monthly summary are OFF."
  echo "Apply updates by hand with: sudo apt update && sudo apt upgrade"
  exit 0
fi

# Keep an earlier --email choice unless a new one is given.
mkdir -p "$CONF_DIR"
if [ -z "$EMAIL" ] && [ -f "$CONF" ]; then
  EMAIL=$(sed -n 's/^REPORT_TO=//p' "$CONF" | tail -1)
fi
EMAIL="${EMAIL:-jblake@zenpawsdvm.com}"
[[ "$EMAIL" =~ ^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$ ]] || { echo "Not an email: $EMAIL"; exit 1; }
printf 'REPORT_TO=%s\nMODE=%s\n' "$EMAIL" "$MODE" > "$CONF"
chmod 644 "$CONF"

echo "== Installing unattended-upgrades"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq unattended-upgrades update-notifier-common python3 >/dev/null

# Eastern time -> server clock (the server is usually on UTC). Uses today's
# offset, so after a daylight-saving change the jobs run an hour earlier or
# later in Eastern time, still in the middle of the night.
et() { date -d "TZ=\"America/New_York\" $(TZ=America/New_York date +%F) $1" +%H:%M; }
T_LISTS=$(et 01:00); T_UPGRADE=$(et 02:00); T_REBOOT=$(et 03:30); T_REPORT=$(et 08:00)

cat > "$AUTO_CONF" <<'EOF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
EOF

cat > "$APT_CONF" <<EOF
// Written by deploy/zenpaws/enable-security-updates.sh. Re-run that script to change it.
// Ubuntu's stock 50unattended-upgrades already limits installs to the security channel.
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-WithUsers "true";
Unattended-Upgrade::Automatic-Reboot-Time "$T_REBOOT";
Unattended-Upgrade::Remove-Unused-Kernel-Packages "true";
Unattended-Upgrade::Remove-New-Unused-Dependencies "true";
Unattended-Upgrade::MinimalSteps "true";
EOF

if [ "$MODE" = monthly ]; then
  UPGRADE_CAL="Sun *-*-01..07 $T_UPGRADE"
else
  UPGRADE_CAL="*-*-* $T_UPGRADE"
fi
mkdir -p /etc/systemd/system/apt-daily.timer.d /etc/systemd/system/apt-daily-upgrade.timer.d
cat > /etc/systemd/system/apt-daily.timer.d/zenpaws.conf <<EOF
[Timer]
OnCalendar=
OnCalendar=*-*-* $T_LISTS
RandomizedDelaySec=10m
EOF
cat > /etc/systemd/system/apt-daily-upgrade.timer.d/zenpaws.conf <<EOF
[Timer]
OnCalendar=
OnCalendar=$UPGRADE_CAL
RandomizedDelaySec=10m
EOF

# ---- monthly summary -------------------------------------------------------
cat > /usr/local/bin/zenpaws-security-report <<'PY'
#!/usr/bin/env python3
"""Emails a short summary of the server's security updates (last 31 days)."""
import datetime, glob, gzip, json, os, re, shutil, socket, subprocess, sys, urllib.request

def sh(cmd):
    try:
        return subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=300).stdout.strip()
    except Exception as exc:  # keep the report going
        return f"(could not run: {exc})"

def read_env(path):
    out = {}
    try:
        for line in open(path):
            m = re.match(r'^([A-Z_][A-Z0-9_]*)=(.*)$', line.strip())
            if m:
                out[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    except OSError:
        pass
    return out

env = read_env("/etc/openvpm.env")
conf = read_env("/etc/zenpaws/security-updates.conf")
to = conf.get("REPORT_TO") or "jblake@zenpawsdvm.com"
mode = conf.get("MODE", "nightly")
since = datetime.datetime.now() - datetime.timedelta(days=31)

# Packages installed by unattended-upgrades in the last 31 days.
installed, errors, runs = [], [], 0
for path in sorted(glob.glob("/var/log/unattended-upgrades/unattended-upgrades.log*")):
    opener = gzip.open if path.endswith(".gz") else open
    try:
        with opener(path, "rt", errors="replace") as fh:
            for line in fh:
                m = re.match(r'^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)', line)
                if not m or datetime.datetime.strptime(m.group(1), "%Y-%m-%d %H:%M:%S") < since:
                    continue
                if "Starting unattended upgrades script" in line:
                    runs += 1
                if "Packages that will be upgraded:" in line:
                    installed += line.split("upgraded:", 1)[1].split()
                if " ERROR " in line:
                    errors.append(line.strip()[:300])
    except OSError:
        pass
installed = sorted(set(installed))

pending = sh("apt-get -s -o Debug::NoLocking=1 dist-upgrade 2>/dev/null | grep '^Inst' | grep -i security | awk '{print $2}'")
pending = [p for p in pending.splitlines() if p]
reboot_needed = os.path.exists("/var/run/reboot-required")
reboot_pkgs = ""
if reboot_needed and os.path.exists("/var/run/reboot-required.pkgs"):
    reboot_pkgs = ", ".join(sorted(set(open("/var/run/reboot-required.pkgs").read().split())))
php = shutil.which("php")
health = sh("curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:3000/api/health") or "no answer"
disk = shutil.disk_usage("/")

lines = [
    f"Server: {socket.gethostname()}  ({sh('lsb_release -ds')}, kernel {os.uname().release})",
    f"Schedule: {'first Sunday of each month' if mode == 'monthly' else 'every night'} ~2 AM ET, reboot only if needed ~3:30 AM ET",
    f"Last boot: {sh('uptime -s')}  (up {sh('uptime -p').replace('up ', '')})",
    "",
    f"Update runs in the last 31 days: {runs}",
    f"Security packages installed ({len(installed)}): " + (", ".join(installed) if installed else "none needed"),
    f"Security updates still waiting ({len(pending)}): " + (", ".join(pending) if pending else "none"),
    "Reboot pending: " + (f"YES, for {reboot_pkgs or 'an update'}; it happens at the next 3:30 AM ET window" if reboot_needed else "no"),
    f"Errors: {len(errors)}" + ("" if not errors else "\n  " + "\n  ".join(errors[-5:])),
    "",
    f"App health check: {'OK' if health == '200' else 'PROBLEM (' + health + ')'}",
    f"Disk: {disk.used * 100 // disk.total}% used of {disk.total // 2**30} GB",
    "PHP installed: " + (f"yes ({sh('php -v | head -1')})" if php else "no (the PHP warnings in Lightsail do not apply)"),
    "",
    "Nothing to do unless something above says PROBLEM, YES or shows errors.",
    "To apply everything by hand: Lightsail > zenpaws-vpm > Connect using SSH, then",
    "  sudo apt update && sudo apt upgrade -y   (and sudo reboot if asked)",
]
needs_look = bool(errors) or health != "200" or bool(pending)
subject = f"ZenPaws server security updates: {'needs a look' if needs_look else 'all good'} ({datetime.date.today():%B %Y})"
body = "\n".join(lines)
print(subject + "\n\n" + body)

key = env.get("RESEND_API_KEY")
sender = env.get("EMAIL_FROM") or "ZenPaws <noreply@zenpawsdvm.com>"
if not key:
    print("\n(RESEND_API_KEY is not set in /etc/openvpm.env; report printed only, not emailed)")
    sys.exit(0)
req = urllib.request.Request(
    "https://api.resend.com/emails",
    data=json.dumps({"from": sender, "to": [to], "subject": subject, "text": body}).encode(),
    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "zenpaws-security-report"},
)
try:
    with urllib.request.urlopen(req, timeout=30) as resp:
        print(f"\nEmailed to {to} (status {resp.status})")
except Exception as exc:
    print(f"\nCould not email the report: {exc}")
    sys.exit(1)
PY
chmod 700 /usr/local/bin/zenpaws-security-report

cat > /etc/systemd/system/zenpaws-security-report.service <<'EOF'
[Unit]
Description=Email the ZenPaws monthly security update summary
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/zenpaws-security-report
EOF
cat > /etc/systemd/system/zenpaws-security-report.timer <<EOF
[Unit]
Description=Monthly ZenPaws security update summary

[Timer]
OnCalendar=*-*-01 $T_REPORT
Persistent=true

[Install]
WantedBy=timers.target
EOF

systemctl daemon-reload
systemctl enable --now unattended-upgrades.service apt-daily.timer apt-daily-upgrade.timer zenpaws-security-report.timer >/dev/null
systemctl restart apt-daily.timer apt-daily-upgrade.timer

# Make sure the app comes back by itself after a reboot.
for svc in openvpm caddy; do
  if systemctl list-unit-files "$svc.service" >/dev/null 2>&1 && [ "$(systemctl is-enabled "$svc" 2>/dev/null)" != enabled ]; then
    systemctl enable "$svc" >/dev/null 2>&1 && echo "Turned on start-at-boot for $svc"
  fi
done

echo "== Checking the settings (dry run, installs nothing)"
unattended-upgrade --dry-run 2>&1 | grep -E "Allowed origins|Packages that will be upgraded|No packages found" | head -5 || true

echo
echo "Automatic security updates are ON ($MODE)."
echo "  package lists:   $T_LISTS server time (1:00 AM ET)"
echo "  security updates: $UPGRADE_CAL server time (2:00 AM ET)"
echo "  reboot if needed: $T_REBOOT server time (3:30 AM ET)"
echo "  monthly summary:  1st of the month $T_REPORT server time (8:00 AM ET) to $EMAIL"
systemctl list-timers apt-daily.timer apt-daily-upgrade.timer zenpaws-security-report.timer --no-pager | head -5

if [ "$REPORT_NOW" = 1 ]; then
  echo; echo "== Sending the summary now"
  /usr/local/bin/zenpaws-security-report || true
fi
