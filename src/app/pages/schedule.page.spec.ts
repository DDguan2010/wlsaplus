import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LocalStore } from '../core/local-store.service';
import { parsePowerSchoolSchedule } from '../core/powerschool-parser';
import { SchedulePage } from './schedule.page';

describe('schedule calendar-day notices', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('shows a no-class Friday in agenda and in the Friday column of week grid', async () => {
    const store = TestBed.inject(LocalStore);
    store.saveSchedule(parsePowerSchoolSchedule(`<table id="tableStudentSchedMatrix">
      <tr><th>Monday<br>02-11-2026</th><th>Friday<br>06-11-2026</th></tr>
      <tr><td class="scheduleClass1" name="attCell20261102">Math<br>Teacher<br>5218<br>09:00 AM - 10:00 AM</td><td class="scheduleNotInSession">Sports meeting</td></tr>
    </table>`, ''));
    const fixture = TestBed.createComponent(SchedulePage);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const friday = [...root.querySelectorAll('.day-section')].find((section) => section.textContent?.includes('Friday'))!;
    expect(friday.querySelector('.day-notice')?.textContent).toContain('Sports meeting');
    expect(friday.querySelector('.day-notice')?.textContent).toContain('All day');
    expect(friday.querySelectorAll('.session-row')).toHaveLength(0);
    expect(friday.querySelector('.day-heading')?.textContent).toContain('0 classes');
    root.querySelector<HTMLButtonElement>('mat-button-toggle[value="grid"] button')!.click();
    await fixture.whenStable();
    const columns = root.querySelectorAll('.matrix-day-notices');
    expect(columns).toHaveLength(7);
    expect(columns[4].textContent).toContain('Sports meeting');
    expect(columns[0].textContent?.trim()).toBe('');
    expect(root.querySelectorAll('.matrix-session')).toHaveLength(1);
  });

  it('persists a holiday-only schedule and anchors the grid to that week', async () => {
    const store = TestBed.inject(LocalStore);
    store.saveSchedule(parsePowerSchoolSchedule(`<table id="tableStudentSchedMatrix"><tr><th>Friday<br>06-11-2026</th></tr><tr><td>Sports meeting</td></tr></table>`, ''));
    const restored = new LocalStore();
    expect(restored.hasSchedule()).toBe(true);
    expect(restored.schedule().days).toEqual([{ date: '2026-11-06', notices: ['Sports meeting'] }]);
    const fixture = TestBed.createComponent(SchedulePage);
    fixture.componentInstance.layout.set('grid');
    await fixture.whenStable();
    expect(fixture.componentInstance.matrixDays()[0].key).toBe('2026-11-02');
    expect(fixture.nativeElement.querySelectorAll('.matrix-day-notices')[4].textContent).toContain('Sports meeting');
    expect(fixture.nativeElement.querySelector('.empty-state')).toBeNull();
  });

  it('loads schedules saved before calendar-day notices were added', async () => {
    TestBed.inject(LocalStore).saveSchedule({
      syncedAt: '', weekStart: '2026-11-07', weekEnd: '2026-11-07', courses: [],
      sessions: [{ id: 'weekend', courseId: null, courseName: 'Art', teacher: '', room: '', startsAt: '2026-11-07T09:00:00', endsAt: '2026-11-07T10:00:00' }],
    });
    const fixture = TestBed.createComponent(SchedulePage);
    fixture.componentInstance.layout.set('grid');
    await fixture.whenStable();
    expect(fixture.componentInstance.matrixDays()[5].sessions[0].courseName).toBe('Art');
    expect(fixture.nativeElement.querySelector('.matrix-session').textContent).toContain('Art');
    expect(fixture.nativeElement.querySelector('.matrix-notice-label')).toBeNull();
  });
});
