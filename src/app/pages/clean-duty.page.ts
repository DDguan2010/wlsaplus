import { Component, ElementRef, OnDestroy, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { RouterLink } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { NgTemplateOutlet } from '@angular/common';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { CleanDutyService, DutyError, prepareDutyPhoto } from '../core/clean-duty.service';
import type { DutyPost, DutyFeed, DutyThread, DutyComment } from '../core/clean-duty.service';
import { LocalizedDatePipe, TranslatePipe } from '../core/i18n.service';

const shanghaiDay = () => new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 10);
@Component({
  imports: [RouterLink, FormsModule, NgTemplateOutlet, LocalizedDatePipe, TranslatePipe, MatProgressSpinnerModule],
  providers: [CleanDutyService],
  templateUrl: './clean-duty.page.html',
  styleUrl: './clean-duty.page.scss',
})
export class CleanDutyPage implements OnInit, OnDestroy {
  readonly api = inject(CleanDutyService);
  readonly groups = [1, 2, 3, 4];
  readonly today = signal(shanghaiDay());
  readonly posts = signal<DutyPost[]>([]);
  readonly completed = computed(() => this.posts().filter((p) => p.day === this.today()).length);
  readonly history = computed(() => [
    ...new Set(
      this.posts()
        .filter((p) => p.day !== this.today())
        .map((p) => p.day),
    ),
  ]);
  readonly next = signal<string | null>(null);
  readonly selected = signal<number | null>(null);
  readonly loading = signal(true);
  readonly checkingAccount = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');
  readonly modalError = signal('');
  readonly active = signal<{ day: string; group: number; mode: 'edit' | 'view' } | null>(null);
  readonly current = computed(() => {
    const a = this.active();
    return a ? this.post(a.day, a.group) : undefined;
  });
  readonly comments = signal<DutyComment[]>([]);
  readonly older = signal<number | null>(null);
  readonly draftPhoto = signal('');
  readonly loadingComments = signal(false);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('panel');
  draftNote = '';
  reply = '';
  private nonce = '';
  private noteVersion = 0;
  private timer?: number;
  private destroyed = false;
  async ngOnInit() {
    this.timer = window.setInterval(() => {
      if (!this.loading() && !this.busy() && !document.hidden && this.today() !== shanghaiDay())
        void this.load();
    }, 30000);
    await Promise.all([this.load(), this.checkAccount()]);
    if (this.api.user() && !this.destroyed) await this.load();
  }
  private async checkAccount() {
    try {
      await this.api.authenticate();
    } catch (err) {
      if (!(err instanceof DutyError && err.status === 401)) this.report(err);
    } finally {
      this.checkingAccount.set(false);
    }
  }
  ngOnDestroy() {
    this.destroyed = true;
    window.clearInterval(this.timer);
  }
  post(day: string, group: number) {
    return this.posts().find((p) => p.day === day && p.class === group);
  }
  photo(key: string) {
    return this.api.base + '/photos/' + key;
  }
  private path(day: string, group: number) {
    return '/posts/' + day + '/' + group;
  }
  private report(err: unknown, modal = false) {
    (modal ? this.modalError : this.error).set(
      err instanceof Error ? err.message : 'Clean Duty is temporarily unavailable.',
    );
  }
  async load(more = false) {
    this.loading.set(true);
    this.error.set('');
    try {
      const feed = await this.api.send<DutyFeed>(
        '/feed' + (more && this.next() ? '?before=' + this.next() : ''),
      );
      this.today.set(feed.today);
      this.selected.set(feed.selected);
      this.next.set(feed.next);
      this.posts.set(more ? [...this.posts(), ...feed.posts] : feed.posts);
    } catch (err) {
      this.report(err);
    } finally {
      this.loading.set(false);
    }
  }
  open(day: string, group: number, mode: 'edit' | 'view') {
    const p = this.post(day, group);
    this.active.set({ day, group, mode });
    this.modalError.set('');
    this.draftPhoto.set('');
    this.draftNote = p?.note || '';
    this.noteVersion = p?.version || 0;
    this.reply = '';
    this.nonce = crypto.randomUUID();
    this.comments.set([]);
    this.older.set(null);
    this.dialog().nativeElement.showModal();
    if (mode === 'view') void this.readComments();
  }
  close() {
    this.dialog().nativeElement.close();
  }
  async choose(event: Event) {
    const input = event.target as HTMLInputElement,
      file = input.files?.[0];
    if (!file) return;
    this.busy.set(true);
    this.modalError.set('');
    try {
      this.draftPhoto.set(await prepareDutyPhoto(file));
    } catch (err) {
      this.report(err, true);
    } finally {
      input.value = '';
      this.busy.set(false);
    }
  }
  async save() {
    const a = this.active();
    if (!a || this.busy()) return;
    this.busy.set(true);
    this.modalError.set('');
    try {
      await this.api.send(this.path(a.day, a.group), 'PUT', {
        note: this.draftNote,
        version: this.noteVersion,
        photo: this.draftPhoto() || null,
      });
      this.close();
      await this.load();
    } catch (err) {
      if (err instanceof DutyError && err.status === 409) {
        this.close();
        await this.load();
        this.report(err);
      } else this.report(err, true);
    } finally {
      this.busy.set(false);
    }
  }
  private replace(updated: DutyPost) {
    this.posts.update((posts) =>
      posts.map((p) => (p.day === updated.day && p.class === updated.class ? updated : p)),
    );
  }
  async like(p: DutyPost) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.modalError.set('');
    try {
      this.replace(
        await this.api.send<DutyPost>(this.path(p.day, p.class) + '/likes', p.liked ? 'DELETE' : 'PUT'),
      );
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
        this.path(a.day, a.group) + '/comments' + (more ? '?before=' + this.older() : ''),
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
      this.replace(
        await this.api.send<DutyPost>(this.path(a.day, a.group) + '/comments', 'POST', {
          body: this.reply,
          nonce: this.nonce,
        }),
      );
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
