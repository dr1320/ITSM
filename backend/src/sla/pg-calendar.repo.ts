import { Injectable } from '@nestjs/common';
import { BusinessCalendar, Weekday, WorkInterval } from './business-calendar';
import type { CalendarRepo, Tx } from './sla.service';

@Injectable()
export class PgCalendarRepo implements CalendarRepo {
  async get(tx: Tx, calendarId: string): Promise<BusinessCalendar> {
    const [cal] = await tx.query<{ id: string; timezone: string; week: Record<string, WorkInterval[]> }>(
      'SELECT id, timezone, week FROM business_calendar WHERE id = $1',
      [calendarId],
    );
    if (!cal) throw new Error(`Calendar ${calendarId} not found`);
    const holidays = await tx.query<{ day: string }>(
      "SELECT to_char(day, 'YYYY-MM-DD') AS day FROM calendar_holiday WHERE calendar_id = $1",
      [calendarId],
    );
    return {
      id: cal.id,
      timezone: cal.timezone,
      week: cal.week as Partial<Record<Weekday, WorkInterval[]>>,
      holidays: new Set(holidays.map((h) => h.day)),
    };
  }
}
