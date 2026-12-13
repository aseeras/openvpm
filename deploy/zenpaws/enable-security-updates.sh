#!/bin/bash
# Keeps the ZenPaws server's Ubuntu security patches applied without anyone
# having to log in, and emails only when something major goes wrong.
#
#   sudo bash enable-security-updates.sh                    # nightly security updates (recommended)
#   sudo bash enable-security-updates.sh --monthly          # only on the first Sunday of each month
#   sudo bash enable-security-updates.sh --email a@b.com    # who gets the problem alerts
#   sudo bash enable-security-updates.sh --test-email       # send one test alert right away
#   sudo bash enable-security-updates.sh --off              # stop automatic updates and the alerts
#
# What it sets up (times are US Eastern, converted to the server's clock):
#   1:00 AM  refresh the package lists
#   2:00 AM  install Ubuntu *security* updates only (unattended-upgrades).
#            Most updates need no restart. If a shared library such as OpenSSL
#            changes, the services using it restart for a few seconds.
#   3:30 AM  reboot, only if an update (usually the kernel) needs one. The app
#            and Caddy start again by themselves; the CRM is down about a minute.
#   8:00 AM  check that it all worked. Email only if something major is wrong:
#            update errors, updates not running or not installing, a needed
#            reboot that has not happened, the app down, or the disk nearly full.
#            The same problem is emailed at most once a week. No news = all good.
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
    --test-email|--report-now) REPORT_NOW=1 ;;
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
  echo "Automatic security updates and the problem alerts are OFF."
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

# ---- daily problem check ----------------------------------------------------
cat > /usr/local/bin/zenpaws-security-report <<'PY'
#!/usr/bin/env python3
"""Daily check of the server's automatic security updates.

Prints a status summary every time, but emails only when something major is
wrong, and the same problem at most once a week:
  - the nightly security update logged errors in the last 2 days
  - the update job has not run for 3 days
  - a reboot an update needs has been waiting more than 36 hours
  - security updates were still waiting at two checks in a row
  - the app's health check fails (checked twice, a minute apart)
  - the disk is over 90% full
Run with --test-email to send one email right away, whatever the status.
"""
import datetime, glob, gzip, hashlib, json, os, re, shutil, socket, subprocess, sys, time, urllib.request

STATE = "/var/lib/zenpaws/security-alert.json"
TEST = "--test-email" in sys.argv or "--report-now" in sys.argv

def sh(cmd):
    try:
        return subprocess.run(cmd, shell=True, capture_output=True, text=True, timeout=300).stdout.strip()
    except Exception as exc:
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
now = datetime.datetime.now()
try:
    state = json.load(open(STATE))
except (OSError, ValueError):
    state = {}

# Unattended-upgrades log: runs, installs and errors.
last_run, installed, errors = None, [], []
for path in sorted(glob.glob("/var/log/unattended-upgrades/unattended-upgrades.log*")):
    opener = gzip.open if path.endswith(".gz") else open
    try:
        with opener(path, "rt", errors="replace") as fh:
            for line in fh:
                m = re.match(r'^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)', line)
                if not m:
                    continue
                t = datetime.datetime.strptime(m.group(1), "%Y-%m-%d %H:%M:%S")
                if "Starting unattended upgrades script" in line and (last_run is None or t > last_run):
                    last_run = t
                if t < now - datetime.timedelta(days=2):
                    continue
                if "Packages that will be upgraded:" in line:
                    installed += line.split("upgraded:", 1)[1].split()
                if " ERROR " in line:
                    errors.append(line.strip()[:300])
    except OSError:
        pass

pending = sorted(set(p for p in sh(
    "apt-get -s -o Debug::NoLocking=1 dist-upgrade 2>/dev/null | grep '^Inst' | grep -i security | awk '{print $2}'"
).splitlines() if p))
reboot_age_h = None
if os.path.exists("/var/run/reboot-required"):
    reboot_age_h = (time.time() - os.path.getmtime("/var/run/reboot-required")) / 3600

def health():
    return sh("curl -s -o /dev/null -w '%{http_code}' --max-time 10 http://127.0.0.1:3000/api/health") or "no answer"
app = health()
if app != "200" and not TEST:
    time.sleep(60)
    app = health()
disk = shutil.disk_usage("/")
disk_pct = disk.used * 100 // disk.total

problems = []
if errors:
    problems.append("The nightly security update reported errors:\n  " + "\n  ".join(errors[-5:]))
# Count from when automatic updates were turned on, so a fresh install doesn't alert.
try:
    since_on = datetime.datetime.fromtimestamp(os.path.getmtime("/etc/apt/apt.conf.d/52zenpaws-security-updates"))
except OSError:
    since_on = now
if now - (last_run or since_on) > datetime.timedelta(days=3):
    problems.append("The nightly security update has not run for 3+ days (last run: %s)." % (last_run or "never"))
if reboot_age_h is not None and reboot_age_h > 36:
    pkgs = ""
    if os.path.exists("/var/run/reboot-required.pkgs"):
        pkgs = ", ".join(sorted(set(open("/var/run/reboot-required.pkgs").read().split())))
    problems.append(f"A reboot has been needed for {int(reboot_age_h)} hours ({pkgs or 'an update'}) but has not happened.")
still_pending = sorted(set(pending) & set(state.get("pending", [])))
if still_pending:
    problems.append(f"{len(still_pending)} security update(s) were not installed two days in a row: " + ", ".join(still_pending))
if app != "200":
    problems.append(f"The app's health check is failing ({app}). The CRM may be down.")
if disk_pct >= 90:
    problems.append(f"The disk is {disk_pct}% full.")

status = [
    f"Server: {socket.gethostname()} ({sh('lsb_release -ds')}, kernel {os.uname().release})",
    f"Last boot: {sh('uptime -s')}",
    f"Last nightly update run: {last_run or 'never'}",
    "Installed in the last 2 days: " + (", ".join(sorted(set(installed))) or "nothing needed"),
    "Waiting now: " + (", ".join(pending) or "none"),
    "Reboot pending: " + ("no" if reboot_age_h is None else f"yes, for {int(reboot_age_h)} hours"),
    f"App health: {'OK' if app == '200' else app}   Disk: {disk_pct}% used",
]
fix = [
    "",
    "To look or fix by hand: Lightsail > zenpaws-vpm > Connect using SSH, then",
    "  sudo apt update && sudo apt upgrade -y   (and sudo reboot if it says one is needed)",
    "Log: /var/log/unattended-upgrades/unattended-upgrades.log",
]

state["pending"] = pending
fingerprint = hashlib.sha256("\n".join(sorted(re.sub(r'\d+', '#', p) for p in problems)).encode()).hexdigest()
send = TEST
if problems and not TEST:
    last = state.get("alerted", {})
    recent = last.get("fingerprint") == fingerprint and time.time() - last.get("at", 0) < 7 * 86400
    send = not recent

if TEST:
    subject = "ZenPaws server: test email (security update alerts are working)"
    body = ("This is a test. You will only get these emails when something major is wrong.\n\n"
            + ("Problems right now:\n- " + "\n- ".join(problems) + "\n\n" if problems else "No problems right now.\n\n")
            + "\n".join(status) + "\n".join(fix))
else:
    subject = "ZenPaws server needs attention: security updates"
    body = "Something major needs a look:\n\n- " + "\n- ".join(problems) + "\n\n" + "\n".join(status) + "\n".join(fix)

print("PROBLEMS:\n- " + "\n- ".join(problems) if problems else "No problems.")
print("\n".join(status))

if send:
    key = env.get("RESEND_API_KEY")
    sender = env.get("EMAIL_FROM") or "ZenPaws <noreply@zenpawsdvm.com>"
    if not key:
        print("(RESEND_API_KEY is not set in /etc/openvpm.env; cannot email)")
    else:
        req = urllib.request.Request(
            "https://api.resend.com/emails",
            data=json.dumps({"from": sender, "to": [to], "subject": subject, "text": body}).encode(),
            headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json", "User-Agent": "zenpaws-security-report"},
        )
        try:
            with urllib.request.urlopen(req, timeout=30) as resp:
                print(f"Emailed {to} (status {resp.status})")
            if problems and not TEST:
                state["alerted"] = {"fingerprint": fingerprint, "at": time.time()}
        except Exception as exc:
            print(f"Could not send the email: {exc}")

os.makedirs(os.path.dirname(STATE), exist_ok=True)
with open(STATE, "w") as fh:
    json.dump(state, fh)
PY
chmod 700 /usr/local/bin/zenpaws-security-report

cat > /etc/systemd/system/zenpaws-security-report.service <<'EOF'
[Unit]
Description=Check ZenPaws security updates and email if something major is wrong
After=network-online.target

[Service]
Type=oneshot
ExecStart=/usr/local/bin/zenpaws-security-report
EOF
cat > /etc/systemd/system/zenpaws-security-report.timer <<EOF
[Unit]
Description=Daily ZenPaws security update check

[Timer]
OnCalendar=*-*-* $T_REPORT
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
echo "  daily check:      $T_REPORT server time (8:00 AM ET); emails $EMAIL only if something major is wrong"
systemctl list-timers apt-daily.timer apt-daily-upgrade.timer zenpaws-security-report.timer --no-pager | head -5

if [ "$REPORT_NOW" = 1 ]; then
  echo; echo "== Sending a test email now"
  /usr/local/bin/zenpaws-security-report --test-email || true
fi
