import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Check, Globe, Lock } from 'lucide-react';
import { useAuth } from '@/features/authentication/AuthContext';
import {
  Field,
  FormError,
  NarrowPage,
  Spinner,
  errorCode,
  errorMessage,
  isNotAvailable,
} from '@/features/authentication/AuthParts';
import { buttonClass } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { dataService } from '@/lib/supabase/dataService';
import { tPath } from '@/lib/tournament/paths';
import { SLUG_MAX, slugFromName, slugProblem, suggestSlug } from '@/lib/tournament/slug';
import { TIMER_SECONDS_DEFAULT, TIMER_SECONDS_MAX, TIMER_SECONDS_MIN } from '@/lib/tournament/limits';
import type { CreateTournamentInput } from '@/types/tenancy';

const MAX_NAME = 80;
const SLUG_DEBOUNCE_MS = 300;

/** Column defaults of tournament_settings (migrations/0001_schema.sql) and the bid clock. */
const DEFAULT_RULES = {
  teams: '6',
  budget: '1000',
  minSquad: '7',
  maxSquad: '10',
  minBid: '50',
  increment: '10',
  timer: String(TIMER_SECONDS_DEFAULT),
};
type Rules = typeof DEFAULT_RULES;
type RuleKey = keyof Rules;

type SlugState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available' }
  | { status: 'invalid' | 'reserved' | 'taken'; suggestion?: string }
  | { status: 'unknown'; message: string };

const SLUG_TEXT = {
  invalid: 'Use 3 to 40 lowercase letters, digits and single hyphens, starting and ending with a letter or digit.',
  reserved: 'That word is reserved. Pick another.',
  taken: 'Another tournament has this link.',
} as const;

/** Keeps what people type close to a valid slug: lowercase, spaces to hyphens, nothing else. */
const cleanSlug = (v: string) =>
  v
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, SLUG_MAX);

const int = (v: string) => (/^\d+$/.test(v.trim()) ? Number(v.trim()) : NaN);

function validateRules(r: Rules, maxTeams: number): Partial<Record<RuleKey, string>> {
  const e: Partial<Record<RuleKey, string>> = {};
  const teams = int(r.teams);
  const budget = int(r.budget);
  const minSquad = int(r.minSquad);
  const maxSquad = int(r.maxSquad);
  const minBid = int(r.minBid);
  const increment = int(r.increment);
  const timer = int(r.timer);
  if (!(teams >= 2 && teams <= maxTeams)) e.teams = `2 to ${maxTeams}.`;
  if (!(budget >= 1 && budget <= 1_000_000)) e.budget = 'A whole number above 0.';
  if (!(minSquad >= 5 && minSquad <= 50)) e.minSquad = '5 to 50.';
  if (!(maxSquad >= 5 && maxSquad <= 50)) e.maxSquad = '5 to 50.';
  else if (minSquad >= 5 && maxSquad < minSquad) e.maxSquad = 'At least the minimum.';
  if (!(minBid >= 1)) e.minBid = 'Above 0.';
  else if (budget >= 1 && minBid > budget) e.minBid = 'Not above the budget.';
  if (!(increment >= 1)) e.increment = 'Above 0.';
  else if (budget >= 1 && increment > budget) e.increment = 'Not above the budget.';
  if (!(timer >= TIMER_SECONDS_MIN && timer <= TIMER_SECONDS_MAX)) e.timer = `${TIMER_SECONDS_MIN} to ${TIMER_SECONDS_MAX} s.`;
  return e;
}

const STEPS = ['Basics', 'Auction rules', 'Teams and captains'] as const;

/** Three segments: the wizard's two steps, then the setup checklist it hands over to. */
const Stepper: React.FC<{ step: 1 | 2 }> = ({ step }) => (
  <div className="flex flex-col gap-3">
    <div className="flex items-center justify-between gap-3">
      <span className="tf-label">New tournament</span>
      <span className="tf-label tabular-nums" aria-live="polite">
        Step {step} of 2
      </span>
    </div>
    <ol className="grid grid-cols-3 gap-1.5" aria-label="Steps">
      {STEPS.map((label, i) => {
        const n = i + 1;
        const state = n < step ? 'done' : n === step ? 'current' : 'todo';
        return (
          <li key={label} className="flex flex-col gap-2" aria-current={state === 'current' ? 'step' : undefined}>
            <span className={`h-1 rounded-full ${state === 'todo' ? 'bg-line' : 'bg-accent'}`} aria-hidden />
            <span className={`text-[11px] sm:text-xs leading-tight ${state === 'todo' ? 'text-muted' : 'text-ink font-semibold'}`}>
              {label}
              {n === 3 && <span className="hidden sm:inline text-muted font-normal"> · next</span>}
            </span>
          </li>
        );
      })}
    </ol>
  </div>
);

/**
 * `/new`: create a tournament (docs/design/MULTI_TENANT.md section 4.4, "Create wizard").
 * Step 1: name, link (live slug check), date, venue, visibility. Step 2: auction rules.
 * Create -> refresh the session -> the tournament's setup checklist (CSV import, captains).
 */
export const NewTournamentPage: React.FC = () => {
  const { memberships, config, refresh } = useAuth();
  const navigate = useNavigate();
  const toast = useToast();

  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [slugEdited, setSlugEdited] = useState(false);
  const [slugState, setSlugState] = useState<SlugState>({ status: 'idle' });
  const [date, setDate] = useState('');
  const [venue, setVenue] = useState('');
  const [isPublic, setIsPublic] = useState(true);
  const [rules, setRules] = useState<Rules>(DEFAULT_RULES);
  const [nameError, setNameError] = useState<string | null>(null);
  const [slugError, setSlugError] = useState<string | null>(null);
  const [ruleErrors, setRuleErrors] = useState<Partial<Record<RuleKey, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const heading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);
  const slugInput = useRef<HTMLInputElement>(null);
  const ruleInputs = useRef<Partial<Record<RuleKey, HTMLInputElement | null>>>({});
  const firstRender = useRef(true);

  const cap = config.limits.tournaments_per_account;
  const maxTeams = config.limits.teams_per_tournament;
  const owned = memberships.filter(m => m.role === 'owner').length;
  const atCap = owned >= cap;
  const host = typeof window !== 'undefined' ? window.location.host : '';

  // Focus the step title when the step changes (not on first load: the name field has it).
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    heading.current?.focus();
  }, [step]);

  // Live slug check: local rules at once, then the server (taken?) after a 300 ms pause.
  useEffect(() => {
    if (!slug) {
      setSlugState({ status: 'idle' });
      return;
    }
    const problem = slugProblem(slug);
    if (problem) {
      setSlugState({ status: problem, suggestion: problem === 'reserved' ? suggestSlug(`${slug}-cup`, []) : undefined });
      return;
    }
    setSlugState({ status: 'checking' });
    let alive = true;
    const timer = window.setTimeout(() => {
      dataService
        .checkSlug(slug)
        .then(res => {
          if (!alive) return;
          if (res.available) setSlugState({ status: 'available' });
          else setSlugState({ status: res.reason ?? 'taken', suggestion: res.suggestion });
        })
        .catch((e: unknown) => {
          if (!alive) return;
          setSlugState({
            status: 'unknown',
            message: isNotAvailable(e)
              ? 'The link is checked when you create the tournament.'
              : 'Could not check the link just now. It is checked again when you create the tournament.',
          });
        });
    }, SLUG_DEBOUNCE_MS);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [slug]);

  const onName = (v: string) => {
    setName(v);
    setNameError(null);
    if (!slugEdited) setSlug(slugFromName(v));
  };

  const onSlug = (v: string) => {
    const next = cleanSlug(v);
    setSlug(next);
    setSlugError(null);
    // Emptying the field hands the link back to the name.
    setSlugEdited(next !== '');
    if (!next) setSlug(slugFromName(name));
  };

  const applySuggestion = (s: string) => {
    setSlug(s);
    setSlugEdited(true);
    setSlugError(null);
    slugInput.current?.focus();
  };

  const setRule = (k: RuleKey) => (e: React.ChangeEvent<HTMLInputElement>) => {
    setRules(r => ({ ...r, [k]: e.target.value }));
    setRuleErrors(errs => ({ ...errs, [k]: undefined }));
  };

  const next = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    let nErr: string | null = null;
    let sErr: string | null = null;
    if (!name.trim()) nErr = 'Give your tournament a name.';
    else if (name.trim().length > MAX_NAME) nErr = `Use at most ${MAX_NAME} characters.`;
    if (!slug) sErr = 'Pick a link for your tournament.';
    else if (slugState.status === 'invalid' || slugState.status === 'reserved' || slugState.status === 'taken') {
      sErr = SLUG_TEXT[slugState.status];
    } else if (slugState.status === 'checking') sErr = 'Still checking the link. One moment.';
    setNameError(nErr);
    setSlugError(sErr);
    if (nErr) return nameInput.current?.focus();
    if (sErr) return slugInput.current?.focus();
    setStep(2);
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const errs = validateRules(rules, maxTeams);
    setRuleErrors(errs);
    const first = (Object.keys(DEFAULT_RULES) as RuleKey[]).find(k => errs[k]);
    if (first) {
      ruleInputs.current[first]?.focus();
      return;
    }
    const input: CreateTournamentInput = {
      name: name.trim(),
      slug,
      tournament_date: date || null,
      venue_name: venue.trim() || null,
      is_public: isPublic,
      timer_seconds: int(rules.timer),
      settings: {
        max_teams: int(rules.teams),
        token_budget_per_team: int(rules.budget),
        min_squad_size: int(rules.minSquad),
        max_squad_size: int(rules.maxSquad),
        min_starting_bid: int(rules.minBid),
        bid_increment: int(rules.increment),
      },
    };
    setBusy(true);
    try {
      const bundle = await dataService.createTournament(input);
      await refresh();
      toast.success(`${bundle.tournament.name} is ready`, 'Next: add teams and players, then invite your captains.');
      navigate(tPath(bundle.tournament.slug, '/admin/setup'), { replace: true });
    } catch (err) {
      setBusy(false);
      const code = errorCode(err);
      if (isNotAvailable(err)) {
        const msg = errorMessage(err, 'Creating tournaments needs the live site.');
        toast.info(msg);
        setFormError(msg);
      } else if (code === 'slug_taken') {
        setSlugState({ status: 'taken', suggestion: suggestSlug(slug, [slug]) });
        setSlugError(SLUG_TEXT.taken);
        setStep(1);
      } else {
        setFormError(errorMessage(err, 'Could not create the tournament. Try again.'));
      }
    }
  };

  /* ------------------------------------------------------------ rendering */

  const slugBad = slugState.status === 'invalid' || slugState.status === 'reserved' || slugState.status === 'taken';
  const slugStatus = (
    <p className="text-xs leading-snug min-h-[1.25rem]" data-testid="wizard-slug-status" data-status={slugState.status} aria-live="polite">
      {slugState.status === 'checking' && <span className="text-muted">Checking…</span>}
      {slugState.status === 'available' && (
        <span className="text-good inline-flex items-center gap-1">
          <Check className="w-3.5 h-3.5" aria-hidden /> Available
        </span>
      )}
      {slugBad && (
        <span className="text-bad">
          {SLUG_TEXT[slugState.status as 'invalid' | 'reserved' | 'taken']}
          {'suggestion' in slugState && slugState.suggestion && slugState.suggestion !== slug && (
            <>
              {' '}
              <button
                type="button"
                className="underline underline-offset-2 text-ink font-semibold"
                onClick={() => applySuggestion(slugState.suggestion!)}
                data-testid="wizard-slug-suggestion"
              >
                Use {slugState.suggestion}
              </button>
            </>
          )}
        </span>
      )}
      {slugState.status === 'unknown' && <span className="text-muted">{slugState.message}</span>}
    </p>
  );

  const ruleField = (k: RuleKey, label: string, opts: { min: number; max?: number; hint?: string }) => (
    <Field label={label} error={ruleErrors[k]} hint={opts.hint}>
      {a11y => (
        <input
          {...a11y}
          ref={el => {
            ruleInputs.current[k] = el;
          }}
          type="number"
          inputMode="numeric"
          min={opts.min}
          max={opts.max}
          step={1}
          required
          value={rules[k]}
          onChange={setRule(k)}
          className="tf-input font-mono tabular-nums"
          data-testid={`wizard-${k}`}
        />
      )}
    </Field>
  );

  return (
    <NarrowPage testId="new-tournament-page" className="flex flex-col gap-5 sm:gap-7 sm:pt-4 lg:pt-8">
      <Stepper step={step} />

      {atCap && (
        <div className="tf-panel p-4 text-sm leading-relaxed" style={{ '--tf-slab': 'var(--warn)', '--tf-panel-slab': '4px' } as React.CSSProperties} role="status">
          You own {owned} of {cap} tournaments, the most one account can have.{' '}
          <Link to="/dashboard" className="underline underline-offset-2 font-semibold">
            Back to your tournaments
          </Link>
        </div>
      )}

      {step === 1 ? (
        <form onSubmit={next} noValidate className="flex flex-col gap-5 sm:gap-7" data-testid="wizard-step-1">
          <h1 ref={heading} tabIndex={-1} className="tf-display text-[40px] sm:text-[56px] outline-none">
            The basics
          </h1>

          <div className="flex flex-col gap-4 sm:gap-5">
            <Field label="Tournament name" error={nameError}>
              {a11y => (
                <input
                  {...a11y}
                  ref={nameInput}
                  autoFocus
                  type="text"
                  maxLength={MAX_NAME}
                  required
                  value={name}
                  onChange={e => onName(e.target.value)}
                  placeholder="Sunday Sevens Cup 2027"
                  className="tf-input"
                  data-testid="wizard-name"
                />
              )}
            </Field>

            <div className="flex flex-col gap-1.5">
              <Field label="Link" error={slugError}>
                {a11y => (
                  <input
                    {...a11y}
                    ref={slugInput}
                    type="text"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={SLUG_MAX}
                    required
                    value={slug}
                    onChange={e => onSlug(e.target.value)}
                    placeholder="sunday-sevens-2027"
                    aria-invalid={a11y['aria-invalid'] ?? (slugBad || undefined)}
                    className="tf-input font-mono"
                    data-testid="wizard-slug"
                  />
                )}
              </Field>
              <p className="text-xs text-muted font-mono truncate" data-testid="wizard-slug-url">
                {host}/t/<span className="text-ink">{slug || '…'}</span>
              </p>
              {slugStatus}
            </div>

            <div className="grid grid-cols-2 gap-3 sm:gap-4">
              <Field label="Date">
                {a11y => (
                  <input
                    {...a11y}
                    type="date"
                    value={date}
                    onChange={e => setDate(e.target.value)}
                    className="tf-input font-mono"
                    data-testid="wizard-date"
                  />
                )}
              </Field>
              <Field label="Venue (optional)">
                {a11y => (
                  <input
                    {...a11y}
                    type="text"
                    maxLength={120}
                    value={venue}
                    onChange={e => setVenue(e.target.value)}
                    placeholder="City Turf"
                    className="tf-input"
                    data-testid="wizard-venue"
                  />
                )}
              </Field>
            </div>

            <div className="flex flex-col gap-2" role="group" aria-labelledby="wizard-visibility">
              <span id="wizard-visibility" className="tf-label">
                Who can see it
              </span>
              <div className="tf-seg self-start">
                <button
                  type="button"
                  className="tf-seg-btn"
                  aria-pressed={isPublic}
                  onClick={() => setIsPublic(true)}
                  data-testid="wizard-public"
                >
                  <Globe className="w-3.5 h-3.5" aria-hidden /> Public
                </button>
                <button
                  type="button"
                  className="tf-seg-btn"
                  aria-pressed={!isPublic}
                  onClick={() => setIsPublic(false)}
                  data-testid="wizard-private"
                >
                  <Lock className="w-3.5 h-3.5" aria-hidden /> Private
                </button>
              </div>
              <p className="text-xs text-muted leading-snug">
                {isPublic
                  ? 'Anyone with the link can follow the auction, fixtures and standings.'
                  : 'Only you, your co-admins and your captains can open it.'}
              </p>
            </div>
          </div>

          <div className="flex items-center justify-between gap-3 pt-1">
            <Link to="/dashboard" className={buttonClass('quiet', 'md')}>
              Cancel
            </Link>
            <button type="submit" className="tf-btn tf-btn-primary tf-btn-lg" data-testid="wizard-next">
              Next <ArrowRight />
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={create} noValidate className="flex flex-col gap-5 sm:gap-7" data-testid="wizard-step-2">
          <div>
            <h1 ref={heading} tabIndex={-1} className="tf-display text-[40px] sm:text-[56px] outline-none">
              Auction rules
            </h1>
            <p className="mt-2 text-sm text-muted truncate">
              {name.trim()} · <span className="font-mono text-xs">/t/{slug}</span>
            </p>
          </div>

          {formError && <FormError testId="wizard-error">{formError}</FormError>}

          <fieldset className="flex flex-col gap-3">
            <legend className="tf-label text-ink mb-2 sm:mb-3">Teams and squads</legend>
            <div className="grid grid-cols-3 gap-3 sm:gap-4">
              {ruleField('teams', 'Teams', { min: 2, max: maxTeams })}
              {ruleField('minSquad', 'Min squad', { min: 5, max: 50 })}
              {ruleField('maxSquad', 'Max squad', { min: 5, max: 50 })}
            </div>
          </fieldset>

          <fieldset className="flex flex-col gap-3">
            <legend className="tf-label text-ink mb-2 sm:mb-3">Bidding</legend>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
              {ruleField('budget', 'Budget', { min: 1, hint: 'Tokens per team' })}
              {ruleField('minBid', 'Opening bid', { min: 1, hint: 'Lowest' })}
              {ruleField('increment', 'Raise by', { min: 1, hint: 'Each bid' })}
              {ruleField('timer', 'Bid timer', { min: TIMER_SECONDS_MIN, max: TIMER_SECONDS_MAX, hint: 'Seconds' })}
            </div>
          </fieldset>

          <p className="text-sm text-muted leading-relaxed border-l-2 border-line pl-3">
            <span className="hidden sm:inline">
              Next, on the setup page: import your teams and players from CSV files, then send each captain their invite link.{' '}
            </span>
            You can change these rules later in Settings.
          </p>

          <div className="flex items-center justify-between gap-3 pt-1">
            <button type="button" className={buttonClass('quiet', 'md')} onClick={() => setStep(1)} disabled={busy}>
              <ArrowLeft /> Back
            </button>
            <button
              type="submit"
              disabled={busy || atCap}
              aria-busy={busy || undefined}
              className="tf-btn tf-btn-primary tf-btn-lg"
              data-testid="wizard-create"
            >
              {busy ? <Spinner /> : 'Create tournament'}
            </button>
          </div>
        </form>
      )}
    </NarrowPage>
  );
};

export default NewTournamentPage;
