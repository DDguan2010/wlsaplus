import { Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { CleanDutyService, DutyError, prepareDutyPhoto } from '../core/clean-duty.service';
import type { AlbumPhoto, DutyPost, DutyFeed, DutyThread, DutyComment } from '../core/clean-duty.service';
import { LocalizedDatePipe, TranslatePipe } from '../core/i18n.service';

interface DraftPhoto extends AlbumPhoto {
  encoded?: string;
  stagedAt?: number;
}

@Component({
  imports: [RouterLink, FormsModule, LocalizedDatePipe, TranslatePipe, MatProgressSpinnerModule],
  providers: [CleanDutyService],
  templateUrl: './clean-duty.page.html',
  styleUrl: './clean-duty.page.scss',
})
export class CleanDutyPage implements OnInit, OnDestroy {
  readonly api = inject(CleanDutyService);
  readonly groups = [1, 2, 3, 4];
  readonly feed = signal<DutyFeed | null>(null);
  readonly months = computed(() => {
    const feed = this.feed();
    const months: string[] = [];
    if (!feed) return months;
    const cursor = new Date(feed.firstMonth + '-01T00:00:00Z');
    do {
      months.push(cursor.toISOString().slice(0, 7));
      cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    } while (cursor.toISOString().slice(0, 7) <= feed.today.slice(0, 7));
    return months;
  });
  readonly monthIndex = computed(() => this.months().indexOf(this.feed()?.month ?? ''));
  readonly loading = signal(true);
  readonly checkingAccount = signal(true);
  readonly busy = signal(false);
  readonly progress = signal<{ step: string; n: number; total: number } | null>(null);
  readonly error = signal('');
  readonly modalError = signal('');
  readonly active = signal<{ month: string; group: number; mode: 'edit' | 'view' } | null>(null);
  readonly current = computed(() => {
    const a = this.active();
    return a ? this.post(a.group) : undefined;
  });
  readonly comments = signal<DutyComment[]>([]);
  readonly older = signal<number | null>(null);
  readonly loadingComments = signal(false);
  readonly drafts = signal<DraftPhoto[]>([]);
  readonly index = signal(0);
  readonly draft = computed(() => this.drafts()[this.index()]);
  readonly visiblePhoto = computed(() => this.current()?.photos[this.index()]);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('panel');
  private readonly strip = viewChild<ElementRef<HTMLElement>>('strip');
  reply = '';
  private nonce = '';
  private timer?: number;
  private destroyed = false;
  private touchStart?: number;

  async ngOnInit() {
    this.timer = window.setInterval(() => {
      const feed = this.feed();
      if (!feed || this.loading() || this.busy() || this.active() || document.hidden) return;
      const day = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
      if (feed.today !== day) void this.load(feed.open || feed.today.slice(0, 7) < feed.firstMonth ? undefined : feed.month);
    }, 30000);
    const [, signedIn] = await Promise.all([this.load(), this.checkAccount()]);
    if (signedIn && !this.destroyed) await this.load(this.feed()?.month);
    this.checkingAccount.set(false);
  }
  private async checkAccount() {
    try {
      await this.api.authenticate();
      return !!this.api.user();
    } catch (err) {
      if (!(err instanceof DutyError && err.status === 401)) this.report(err);
      return false;
    }
  }
  ngOnDestroy() {
    this.destroyed = true;
    window.clearInterval(this.timer);
  }
  post(group: number) {
    return this.feed()?.posts.find(p => p.class === group);
  }
  canEdit(group: number) {
    const feed = this.feed();
    const post = this.post(group);
    return this.api.user() && feed?.open && !this.checkingAccount() &&
      (!feed.selected || feed.selected === group) && (!post || post.owned);
  }
  photo(item: DraftPhoto): string {
    return item.encoded ? 'data:image/jpeg;base64,' + item.encoded : this.api.base + '/photos/' + item.photo;
  }
  private path(month: string, group: number) {
    return '/albums/' + month + '/' + group;
  }
  private report(err: unknown, modal = false) {
    (modal ? this.modalError : this.error).set(
      err instanceof Error ? err.message : 'Class albums are temporarily unavailable.',
    );
  }
  async load(month?: string) {
    this.loading.set(true);
    this.error.set('');
    try {
      this.feed.set(await this.api.send<DutyFeed>('/albums' + (month ? '?month=' + month : '')));
    } catch (err) {
      this.report(err);
    } finally {
      this.loading.set(false);
    }
  }
  async changeMonth(month: string) {
    if (!month || this.loading() || this.busy() || this.checkingAccount()) return;
    await this.load(month);
  }
  open(group: number, mode: 'edit' | 'view', index = 0) {
    const feed = this.feed();
    if (!feed || this.loading() || this.busy() || (mode === 'edit' && !this.canEdit(group))) return;
    this.active.set({ month: feed.month, group, mode });
    this.modalError.set('');
    this.index.set(index);
    this.drafts.set(mode === 'edit' ? this.post(group)?.photos.map(item => ({...item})) ?? [] : []);
    this.reply = '';
    this.nonce = crypto.randomUUID();
    this.comments.set([]);
    this.older.set(null);
    this.dialog().nativeElement.showModal();
    this.dialog().nativeElement.scrollTop = 0;
    if (mode === 'view') void this.readComments();
  }
  close() {
    this.dialog().nativeElement.close();
    this.active.set(null);
    this.drafts.set([]);
  }
  selectPhoto(index: number) {
    this.index.set(index);
    requestAnimationFrame(() => {
      const strip = this.strip()?.nativeElement;
      const item = strip?.children[index];
      if (!strip || !item || this.index() !== index) return;
      const bounds = strip.getBoundingClientRect();
      const thumb = item.getBoundingClientRect();
      if (thumb.left < bounds.left) strip.scrollLeft += thumb.left - bounds.left;
      if (thumb.right > bounds.right) strip.scrollLeft += thumb.right - bounds.right;
    });
  }
  step(delta: number) {
    const count = this.current()?.photos.length;
    if (count && this.active()?.mode === 'view') this.selectPhoto((this.index() + delta + count) % count);
  }
  startSwipe(event: TouchEvent) {
    this.touchStart = event.touches.length === 1 ? event.touches[0].clientX : undefined;
  }
  endSwipe(event: TouchEvent) {
    if (this.touchStart === undefined || !event.changedTouches.length) return;
    const dx = event.changedTouches[0].clientX - this.touchStart;
    if (Math.abs(dx) > 55) this.step(dx > 0 ? -1 : 1);
    this.touchStart = undefined;
  }
  async choose(event: Event) {
    const input = event.target as HTMLInputElement;
    const files = Array.from(input.files ?? []);
    input.value = '';
    if (!files.length || this.busy()) return;
    const start = this.drafts().length;
    if (files.length + start > 36) {
      this.modalError.set('Choose up to 36 photos per album.');
      return;
    }
    this.busy.set(true);
    this.modalError.set('');
    try {
      const additions: DraftPhoto[] = [];
      for (const file of files) {
        if (this.destroyed) return;
        this.progress.set({ step: 'Preparing {n} of {total}', n: additions.length + 1, total: files.length });
        const encoded = await prepareDutyPhoto(file);
        additions.push({ photo: '', date: this.feed()!.today, event: '', highlight: '', encoded });
      }
      this.drafts.update(items => [...items, ...additions]);
      this.selectPhoto(start);
    } catch (err) {
      this.report(err, true);
    } finally {
      this.busy.set(false);
      this.progress.set(null);
    }
  }
  removePhoto() {
    const index = this.index();
    this.drafts.update(items => items.filter((_, i) => i !== index));
    this.selectPhoto(Math.max(0, Math.min(index, this.drafts().length - 1)));
    this.modalError.set('');
  }
  setCaption(field: 'date' | 'event' | 'highlight', event: Event) {
    // Read the live selection even if the user types before the next render.
    this.draft()[field] = (event.target as HTMLInputElement | HTMLTextAreaElement).value;
    this.modalError.set('');
  }
  copyCaption() {
    const { date, event, highlight } = this.draft();
    for (const item of this.drafts()) Object.assign(item, { date, event, highlight });
    this.modalError.set('');
  }
  async save() {
    const a = this.active();
    const items = this.drafts();
    if (!a || this.busy() || !items.length || !this.canEdit(a.group)) return;
    const incomplete = items.findIndex(p => !p.date || p.date > this.feed()!.today || !p.event.trim() || !p.highlight.trim());
    if (incomplete >= 0) {
      this.selectPhoto(incomplete);
      this.modalError.set('Add a valid date, an event and a highlight to each photo.');
      return;
    }
    this.busy.set(true);
    this.modalError.set('');
    try {
      const photos: AlbumPhoto[] = [];
      for (const item of items) {
        if (this.destroyed) return;
        this.progress.set({ step: 'Uploading {n} of {total}', n: photos.length + 1, total: items.length });
        // A failed request can be retried without resending the photos that already reached D1.
        if (item.encoded && (!item.stagedAt || Date.now() - item.stagedAt > 50 * 60000)) {
          const upload = await this.api.send<{ photo: string }>('/albums/' + a.month + '/uploads', 'POST', { photo: item.encoded });
          item.photo = upload.photo;
          item.stagedAt = Date.now();
        }
        photos.push({ photo: item.photo, date: item.date, event: item.event, highlight: item.highlight });
      }
      await this.api.send(this.path(a.month, a.group), 'PUT', { photos, version: this.current()?.version ?? 0 });
      this.close();
      await this.load(a.month);
    } catch (err) {
      if (err instanceof DutyError && err.status === 409) {
        this.close();
        await this.load();
        this.report(err);
      } else this.report(err, true);
    } finally {
      this.progress.set(null);
      this.busy.set(false);
    }
  }
  private replace(updated: DutyPost) {
    this.feed.update(feed => feed && feed.month === updated.month
      ? { ...feed, posts: feed.posts.map(p => p.class === updated.class ? updated : p) }
      : feed);
    if (this.active()?.group === updated.class && this.index() >= updated.photos.length) this.index.set(0);
  }
  async like(p: DutyPost) {
    if (this.busy() || this.loading()) return;
    this.busy.set(true);
    this.error.set('');
    this.modalError.set('');
    try {
      this.replace(await this.api.send<DutyPost>(this.path(p.month, p.class) + '/likes', p.liked ? 'DELETE' : 'PUT'));
    } catch (err) {
      this.report(err, !!this.active());
    } finally {
      this.busy.set(false);
    }
  }
  async readComments(more = false) {
    const a = this.active();
    if (!a) return;
    this.loadingComments.set(true);
    this.modalError.set('');
    try {
      const data = await this.api.send<DutyThread>(
        this.path(a.month, a.group) + '/comments' + (more ? '?before=' + this.older() : ''),
      );
      if (this.active() !== a) return;
      this.comments.set(more ? [...this.comments(), ...data.items] : data.items);
      this.older.set(data.next);
    } catch (err) {
      if (this.active() === a) this.report(err, true);
    } finally {
      if (this.active() === a) this.loadingComments.set(false);
    }
  }
  async comment() {
    const a = this.active();
    if (!a || !this.reply.trim() || this.busy()) return;
    this.busy.set(true);
    this.modalError.set('');
    try {
      this.replace(await this.api.send<DutyPost>(this.path(a.month, a.group) + '/comments', 'POST', {
        body: this.reply, nonce: this.nonce,
      }));
      this.reply = '';
      this.nonce = crypto.randomUUID();
      await this.readComments();
    } catch (err) {
      this.report(err, true);
    } finally {
      this.busy.set(false);
    }
  }
}
