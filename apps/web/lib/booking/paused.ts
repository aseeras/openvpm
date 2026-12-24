/**
 * "Requests paused" notice for a practice's appointment request page.
 *
 * A practice can unpublish its public request page and leave a short message
 * (for example "We open in March"). While that message is set and the page is
 * unpublished, the public page shows the message instead of "not available",
 * and signed-in portal clients can't send appointment requests either.
 * Publishing the page again ends the pause.
 */

import { and, eq, isNull } from "drizzle-orm";
import { bookingPages, practices } from "@openpims/db";
import { parseBookingPageConfig } from "@/lib/booking/page-config";

/** The pause message from a booking page row, or null when not paused. */
export function pausedMessageFor(page: {
  published: boolean;
  config: unknown;
}): string | null {
  if (page.published) return null;
  const message = parseBookingPageConfig(page.config).pausedMessage;
  return message ? message : null;
}

/** The practice's current pause message, or null when requests are open. */
export async function bookingPausedMessage(
  db: any,
  practiceId: string,
): Promise<string | null> {
  const [page] = await db
    .select({ published: bookingPages.published, config: bookingPages.config })
    .from(bookingPages)
    .where(
      and(eq(bookingPages.practiceId, practiceId), isNull(bookingPages.deletedAt)),
    )
    .limit(1);
  return page ? pausedMessageFor(page) : null;
}

/** Public view of a paused page by slug, or null when it isn't paused. */
export async function pausedBookingPageBySlug(db: any, slug: string) {
  const [row] = await db
    .select({
      published: bookingPages.published,
      config: bookingPages.config,
      practice: {
        name: practices.name,
        logoUrl: practices.logoUrl,
        phone: practices.phone,
        email: practices.email,
      },
    })
    .from(bookingPages)
    .innerJoin(practices, eq(practices.id, bookingPages.practiceId))
    .where(
      and(
        eq(bookingPages.slug, slug),
        isNull(bookingPages.deletedAt),
        isNull(practices.deletedAt),
      ),
    )
    .limit(1);
  if (!row) return null;
  const message = pausedMessageFor(row);
  if (!message) return null;
  return {
    message,
    accentColor: parseBookingPageConfig(row.config).accentColor,
    practice: row.practice as {
      name: string;
      logoUrl: string | null;
      phone: string | null;
      email: string | null;
    },
  };
}
