'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  Plus, Mail, Loader2, X, Trash2, ShieldCheck, Clock, Users2, AlertTriangle,
  MoreVertical, Pause, Play, UserX,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input, Label, FieldError } from '@/components/ui/input';
import { PageHeader } from '@/components/app/page-header';
import { PermissionsPicker } from '@/components/app/permissions-picker';
import {
  apiErrorMessage, endpoints,
  type FarmMemberDto, type StaffInviteDto,
} from '@/lib/api';
import { Gate } from '@/lib/access';
import { useHydrated } from '@/lib/use-hydrated';
import { readUser } from '@/lib/auth';
import { readCurrentFarmId, useCurrentFarmId } from '@/lib/farm-context';
import { fmtDate } from '@/lib/format';
import { STAFF_DEFAULT_PRESET, type FarmRole } from '@/lib/permissions';
import { cn } from '@/lib/utils';
import { LoadFailed } from '@/components/app/load-failed';
import { failedWithNothingToShow } from '@/lib/load-failure';

/**
 * Team page — manage farm members and outstanding invites.
 *
 * Lists active + invited members, plus a separate table for pending
 * staff-invite rows that haven't been accepted yet. The Invite dialog
 * uses a proper checkbox picker (no JSON) so the owner knows exactly
 * what they're granting.
 *
 * Team membership is farm-scoped: this page only ever shows members
 * for the currently-selected farm context. Switching farm (via the
 * Farms page) flips the query key and the list refetches.
 */
export default function UsersPage() {
  const farmId = useCurrentFarmId();
  const [openInvite, setOpenInvite] = useState(false);

  const members = useQuery({
    queryKey: ['farm-members', farmId],
    queryFn: () => endpoints.listFarmMembers(farmId as string),
    enabled: !!farmId,
  });
  const membersUnreadable = failedWithNothingToShow(members);

  const invites = useQuery({
    queryKey: ['farm-invites', farmId],
    queryFn: () => endpoints.listInvites(),
    enabled: !!farmId,
  });

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Team"
        title="Farm members"
        description="Owners, managers and staff who can access this farm. Permissions are farm-scoped, so adding someone here only grants access to this one farm."
        actions={
          <Gate perm="staff_manage.create">
            <Button size="sm" className="h-10" onClick={() => setOpenInvite(true)}>
              <Plus className="h-3.5 w-3.5" />
              Invite member
            </Button>
          </Gate>
        }
      />

      <section>
        <h2 className="mb-2 text-[0.75rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
          Active members
        </h2>
        {members.isLoading ? (
          <SkeletonRows />
        ) : membersUnreadable ? (
          <LoadFailed error={members.error} what="the people on this farm" onRetry={() => void members.refetch()} />
        ) : (members.data?.members ?? []).filter((m) => m.status !== 'removed').length === 0 ? (
          <EmptyState title="No team members yet" body="Invite your first staff member to get started." />
        ) : (
          <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
            {members.data!.members
              .filter((m) => m.status !== 'removed')
              .map((m, i, arr) => (
                <MemberRow key={String(m.userId)} member={m} divider={i < arr.length - 1} />
              ))}
          </div>
        )}
      </section>

      <section>
        <h2 className="mb-2 text-[0.75rem] font-semibold tracking-tight text-[var(--color-brand-primary-deep)]">
          Pending invites
        </h2>
        {invites.isLoading ? (
          <SkeletonRows count={2} />
        ) : (invites.data?.invites ?? []).filter((i) => i.status === 'invited').length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-6 text-center">
            <p className="text-[0.78125rem] text-[var(--color-brand-muted)]">
              No pending invites. New invitations show up here until they&rsquo;re accepted.
            </p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
            {invites.data!.invites
              .filter((i) => i.status === 'invited')
              .map((inv, i, arr) => (
                <InviteRow key={inv.id} invite={inv} divider={i < arr.length - 1} />
              ))}
          </div>
        )}
      </section>

      <InviteDialog open={openInvite} onClose={() => setOpenInvite(false)} />
    </div>
  );
}

function MemberRow({ member, divider }: { member: FarmMemberDto; divider: boolean }) {
  const qc = useQueryClient();
  const farmId = readCurrentFarmId();
  // Hydration-gated: localStorage does not exist on the server, so
  // rendering from it on the first client pass is a text mismatch —
  // React #418, which throws the server markup away and re-runs the
  // tree. Offline, that recovery is what turned a working page into
  // "a client-side exception has occurred".
  const __hydrated = useHydrated();
  const me = __hydrated ? readUser() : null;
  const isSelf = me && String(me.id) === String(member.userId);

  const [menuOpen, setMenuOpen] = useState(false);
  const [editingPerms, setEditingPerms] = useState(false);
  const [confirmingRemove, setConfirmingRemove] = useState(false);

  const initial = (member.name ?? 'F').trim().charAt(0).toUpperCase();
  const statusTone =
    member.status === 'active' ? 'bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]'
    : member.status === 'invited' ? 'bg-amber-50 text-amber-700'
    : 'bg-rose-50 text-rose-700';

  const setStatus = useMutation({
    mutationFn: (next: 'active' | 'suspended') =>
      endpoints.updateFarmMember(farmId as string, member.userId, { status: next }),
    onSuccess: (_res, next) => {
      toast.success(next === 'suspended' ? `${member.name} suspended.` : `${member.name} reactivated.`);
      qc.invalidateQueries({ queryKey: ['farm-members', farmId] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not update member status.')),
  });

  const remove = useMutation({
    mutationFn: () => endpoints.removeFarmMember(farmId as string, member.userId),
    onSuccess: () => {
      toast.success(`${member.name} removed from farm.`);
      qc.invalidateQueries({ queryKey: ['farm-members', farmId] });
      setConfirmingRemove(false);
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not remove member.')),
  });

  return (
    <div className={cn('flex items-center gap-3 px-4 py-3', divider && 'border-b border-[var(--color-brand-border)]')}>
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gradient-to-br from-[var(--color-brand-primary)] to-[var(--color-brand-primary-deep)] text-[0.75rem] font-bold text-white">
        {initial}
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">
          {member.name}
          {isSelf && <span className="ml-1.5 text-[0.625rem] font-semibold uppercase tracking-wider text-[var(--color-brand-muted-soft)]">(you)</span>}
        </p>
        <p className="truncate text-[0.71875rem] text-[var(--color-brand-muted)]">{member.email}</p>
      </div>
      <div className="hidden text-right sm:block">
        <p className="text-[0.6875rem] font-semibold uppercase tracking-wider text-[var(--color-brand-muted-soft)]">
          {member.role}
        </p>
        <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">
          {member.joinedAt ? `Joined ${fmtDate(member.joinedAt)}` : 'Pending'}
        </p>
      </div>
      <span className={cn('rounded-full px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider', statusTone)}>
        {member.status}
      </span>

      {!isSelf && (
        <Gate perm="staff_manage.update">
          <div className="relative">
            <button
              type="button"
              aria-label="Member actions"
              onClick={() => setMenuOpen((v) => !v)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-surface-soft)]"
            >
              <MoreVertical className="h-4 w-4" />
            </button>
            {menuOpen && (
              <>
                <div className="fixed inset-0 z-40" onClick={() => setMenuOpen(false)} />
                <div className="absolute right-0 top-9 z-50 w-52 overflow-hidden rounded-lg border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] shadow-lg">
                  {member.role === 'staff' && (
                    <button
                      type="button"
                      onClick={() => { setEditingPerms(true); setMenuOpen(false); }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-[0.78125rem] font-semibold text-[var(--color-brand-fg)] hover:bg-[var(--color-brand-surface-soft)]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5" />
                      Edit permissions
                    </button>
                  )}
                  {member.status === 'active' && (
                    <button
                      type="button"
                      disabled={setStatus.isPending}
                      onClick={() => { setStatus.mutate('suspended'); setMenuOpen(false); }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-[0.78125rem] font-semibold text-amber-800 hover:bg-amber-50 disabled:opacity-60"
                    >
                      <Pause className="h-3.5 w-3.5" />
                      Suspend
                    </button>
                  )}
                  {member.status === 'suspended' && (
                    <button
                      type="button"
                      disabled={setStatus.isPending}
                      onClick={() => { setStatus.mutate('active'); setMenuOpen(false); }}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-[0.78125rem] font-semibold text-[var(--color-brand-primary-deep)] hover:bg-[var(--color-brand-surface-soft)] disabled:opacity-60"
                    >
                      <Play className="h-3.5 w-3.5" />
                      Reactivate
                    </button>
                  )}
                  <Gate perm="staff_manage.delete">
                    <button
                      type="button"
                      onClick={() => { setConfirmingRemove(true); setMenuOpen(false); }}
                      className="flex w-full items-center gap-2 border-t border-[var(--color-brand-border)] px-3 py-2 text-left text-[0.78125rem] font-semibold text-[var(--color-brand-danger)] hover:bg-rose-50"
                    >
                      <UserX className="h-3.5 w-3.5" />
                      Remove from farm
                    </button>
                  </Gate>
                </div>
              </>
            )}
          </div>
        </Gate>
      )}

      {editingPerms && (
        <EditPermissionsDialog
          member={member}
          onClose={() => setEditingPerms(false)}
        />
      )}
      {confirmingRemove && (
        <ConfirmRemoveDialog
          member={member}
          submitting={remove.isPending}
          onClose={() => setConfirmingRemove(false)}
          onConfirm={() => remove.mutate()}
        />
      )}
    </div>
  );
}

function EditPermissionsDialog({ member, onClose }: { member: FarmMemberDto; onClose: () => void }) {
  const qc = useQueryClient();
  const farmId = readCurrentFarmId();
  const initial: Record<string, true> = (member.permissions && typeof member.permissions === 'object'
    ? Object.fromEntries(Object.entries(member.permissions).filter(([, v]) => v === true))
    : { ...STAFF_DEFAULT_PRESET }) as Record<string, true>;
  const [permissions, setPermissions] = useState<Record<string, true>>(initial);
  const [error, setError] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: () => endpoints.updateFarmMember(farmId as string, member.userId, { permissions }),
    onSuccess: () => {
      toast.success(`Permissions updated for ${member.name}.`);
      qc.invalidateQueries({ queryKey: ['farm-members', farmId] });
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, 'Could not save permissions.')),
  });

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center">
      <div aria-hidden className="animate-fade-in absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="animate-fade-up relative z-10 flex max-h-[92vh] w-full flex-col sheet-clip rounded-t-2xl bg-[var(--color-brand-surface)] shadow-[0_30px_80px_-30px_rgba(15,80,30,0.30)] sm:max-w-[640px] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-[var(--color-brand-border)] px-5 py-4">
          <div>
            <p className="text-[0.875rem] font-bold text-[var(--color-brand-fg)]">Edit permissions</p>
            <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">{member.name} · {member.email}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-surface-soft)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="flex-1 min-h-0 space-y-4 overflow-y-auto px-5 py-5">
          <PermissionsPicker value={permissions} onChange={setPermissions} />
          <FieldError message={error ?? undefined} />
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-5 py-4">
          <Button variant="outline" size="sm" className="h-10" onClick={onClose} disabled={save.isPending}>
            Cancel
          </Button>
          <Button size="sm" className="h-10" disabled={save.isPending} onClick={() => { setError(null); save.mutate(); }}>
            {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save permissions
          </Button>
        </div>
      </div>
    </div>
  );
}

function ConfirmRemoveDialog({
  member, submitting, onClose, onConfirm,
}: {
  member: FarmMemberDto;
  submitting: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center">
      <div aria-hidden className="animate-fade-in absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="animate-fade-up relative z-10 flex w-full flex-col sheet-clip rounded-t-2xl bg-[var(--color-brand-surface)] shadow-[0_30px_80px_-30px_rgba(180,30,40,0.20)] sm:max-w-[440px] sm:rounded-2xl">
        <div className="px-5 py-5">
          <p className="text-[0.875rem] font-bold text-[var(--color-brand-fg)]">Remove {member.name}?</p>
          <p className="mt-1 text-[0.78125rem] leading-relaxed text-[var(--color-brand-muted)]">
            They lose access to this farm immediately. Their record & expense history stays on file
            under their name. You can re-invite them later.
          </p>
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-5 py-4">
          <Button variant="outline" size="sm" className="h-10" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            size="sm"
            className="h-10 bg-[var(--color-brand-danger)] hover:bg-[var(--color-brand-danger-deep)]"
            onClick={onConfirm}
            disabled={submitting}
          >
            {submitting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserX className="h-3.5 w-3.5" />}
            Remove
          </Button>
        </div>
      </div>
    </div>
  );
}

function InviteRow({ invite, divider }: { invite: StaffInviteDto; divider: boolean }) {
  const qc = useQueryClient();
  const farmId = readCurrentFarmId();
  const revoke = useMutation({
    mutationFn: () => endpoints.revokeInvite(invite.id),
    onSuccess: () => {
      toast.success('Invite revoked.');
      qc.invalidateQueries({ queryKey: ['farm-invites', farmId] });
    },
    onError: (err) => toast.error(apiErrorMessage(err, 'Could not revoke invite.')),
  });

  const expiringSoon = invite.expiresAt && new Date(invite.expiresAt).getTime() - Date.now() < 24 * 3600_000;

  return (
    <div className={cn('flex items-center gap-3 px-4 py-3', divider && 'border-b border-[var(--color-brand-border)]')}>
      <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[var(--color-brand-surface-soft)] text-[var(--color-brand-muted)]">
        <Mail className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[0.8125rem] font-semibold text-[var(--color-brand-fg)]">{invite.email}</p>
        <p className="truncate text-[0.71875rem] text-[var(--color-brand-muted)]">
          <span className="uppercase tracking-wider">{invite.role}</span>
          {' · '}
          {invite.expiresAt ? (
            <span className={cn(expiringSoon && 'text-amber-700')}>
              {expiringSoon && <AlertTriangle className="mr-0.5 inline h-3 w-3" />}
              Expires {fmtDate(invite.expiresAt)}
            </span>
          ) : 'No expiry'}
        </p>
      </div>
      <span className="hidden rounded-full bg-amber-50 px-2 py-0.5 text-[0.625rem] font-bold uppercase tracking-wider text-amber-700 sm:inline-flex sm:items-center sm:gap-1">
        <Clock className="h-2.5 w-2.5" />
        Pending
      </span>
      <Gate perm="staff_manage.delete">
        <Button
          size="sm"
          variant="outline"
          className="h-9"
          disabled={revoke.isPending}
          onClick={() => revoke.mutate()}
        >
          {revoke.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">Revoke</span>
        </Button>
      </Gate>
    </div>
  );
}

function SkeletonRows({ count = 3 }: { count?: number }) {
  return (
    <div className="overflow-hidden rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface)]">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className={cn('h-14 animate-pulse bg-[var(--color-brand-surface-soft)]', i < count - 1 && 'border-b border-[var(--color-brand-border)]')} />
      ))}
    </div>
  );
}

function EmptyState({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-xl border border-dashed border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] p-8 text-center">
      <span className="mx-auto inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
        <Users2 className="h-4 w-4" />
      </span>
      <p className="mt-3 text-[0.8125rem] font-bold text-[var(--color-brand-fg)]">{title}</p>
      <p className="mt-1 text-[0.75rem] text-[var(--color-brand-muted)]">{body}</p>
    </div>
  );
}

function InviteDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const farmId = readCurrentFarmId();

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<FarmRole>('staff');
  const [permissions, setPermissions] = useState<Record<string, true>>({ ...STAFF_DEFAULT_PRESET });
  const [error, setError] = useState<string | null>(null);

  const invite = useMutation({
    mutationFn: () => endpoints.createInvite({
      email: email.trim().toLowerCase(),
      role,
      // Owner/manager bypass permissions server-side — only meaningful
      // for the staff role.
      permissions: role === 'staff' ? permissions : undefined,
      expiresInHours: 168, // 7 days — a humane default
    }),
    onSuccess: () => {
      toast.success(`Invite sent to ${email}.`);
      qc.invalidateQueries({ queryKey: ['farm-invites', farmId] });
      setEmail('');
      setRole('staff');
      setPermissions({ ...STAFF_DEFAULT_PRESET });
      setError(null);
      onClose();
    },
    onError: (err) => setError(apiErrorMessage(err, 'Could not send invite.')),
  });

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center sm:items-center">
      <div aria-hidden className="animate-fade-in absolute inset-0 bg-black/40" onClick={onClose} />
      <div className="animate-fade-up relative z-10 flex max-h-[92vh] w-full flex-col sheet-clip rounded-t-2xl bg-[var(--color-brand-surface)] shadow-[0_30px_80px_-30px_rgba(15,80,30,0.30)] sm:max-w-[640px] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-[var(--color-brand-border)] px-5 py-4">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-[var(--color-brand-accent)] text-[var(--color-brand-primary-deep)]">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <div>
              <p className="text-[0.875rem] font-bold text-[var(--color-brand-fg)]">Invite a member</p>
              <p className="text-[0.6875rem] text-[var(--color-brand-muted)]">They&rsquo;ll get an email with a 7-day join link.</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[var(--color-brand-muted)] hover:bg-[var(--color-brand-surface-soft)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form
          onSubmit={(e) => { e.preventDefault(); setError(null); invite.mutate(); }}
          className="flex-1 min-h-0 space-y-4 overflow-y-auto px-5 py-5"
        >
          <div>
            <Label htmlFor="email">Email *</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="member@example.com"
              required
            />
          </div>

          <div>
            <Label>Role</Label>
            <div className="grid gap-2 sm:grid-cols-3">
              {(['owner', 'manager', 'staff'] as const).map((r) => (
                <button
                  type="button"
                  key={r}
                  onClick={() => setRole(r)}
                  className={cn(
                    'rounded-xl border-2 p-3 text-left transition-all',
                    role === r
                      ? 'border-[var(--color-brand-primary)] bg-[var(--color-brand-accent)]/40'
                      : 'border-[var(--color-brand-input-border)] bg-[var(--color-brand-surface)] hover:border-[var(--color-brand-primary)]/40',
                  )}
                >
                  <p className="text-[0.8125rem] font-bold capitalize text-[var(--color-brand-fg)]">{r}</p>
                  <p className="mt-0.5 text-[0.6875rem] text-[var(--color-brand-muted)]">
                    {r === 'owner'
                      ? 'Full access incl. billing + members.'
                      : r === 'manager'
                        ? 'Full access except owner-only actions.'
                        : 'Custom permissions. Pick below.'}
                  </p>
                </button>
              ))}
            </div>
          </div>

          {/*
            WHAT THEY WILL ACTUALLY RECORD, said here rather than
            discovered weeks later.

            Permissions decide what this person may do. The daily
            record form is a separate thing: it follows the farm's own
            capture settings until they change it for themselves. That
            split is reasonable and completely invisible, and it used
            to end with an owner seeing six steps, their new staff
            seeing four, and the vaccination entries never arriving.
          */}
          <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)] p-3.5 text-[0.75rem] text-[var(--color-brand-muted)]">
            Their daily record form starts with everything this farm records, set
            under{' '}
            <Link
              href="/settings/farm/daily-record"
              className="font-semibold text-[var(--color-brand-primary)] underline underline-offset-2"
            >
              Farm daily record defaults
            </Link>
            . They can shorten their own form later, but never beyond what the farm allows.
          </div>

          {role === 'staff' && (
            <div>
              <Label>Permissions</Label>
              <PermissionsPicker value={permissions} onChange={setPermissions} />
            </div>
          )}

          {role !== 'staff' && (
            <div className="rounded-xl border border-[var(--color-brand-border)] bg-[var(--color-brand-surface-soft)] p-3.5 text-[0.75rem] text-[var(--color-brand-muted)]">
              {role === 'owner'
                ? 'Owners can do everything on the farm, including billing, removing members, and managing other owners. Grant carefully.'
                : 'Managers can do everything except transferring ownership and certain billing limits. They cannot grant the owner role.'}
            </div>
          )}

          <FieldError message={error ?? undefined} />
        </form>

        <div className="border-t border-[var(--color-brand-border)] bg-[var(--color-brand-surface)] px-5 py-4">
          <Button
            type="button"
            size="block"
            disabled={!email.trim() || invite.isPending}
            onClick={() => { setError(null); invite.mutate(); }}
          >
            {invite.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            <Mail className="h-4 w-4" />
            Send invite
          </Button>
        </div>
      </div>
    </div>
  );
}
