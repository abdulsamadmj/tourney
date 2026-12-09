import React, { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarPlus, Clock, Lock, Plus, Save, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { Team, TournamentSettings } from '@/types/database.types';
import type { BracketMode, BreakMode, FormatConfig, FormatType, KnockoutDecider, MatchDay, PotSeeding, TournamentStage } from '@/lib/tournament/format/contract';
import { DEFAULT_KNOCKOUT_GAP_MINUTES } from '@/lib/tournament/format/contract';
import { planSummary, planTournament } from '@/lib/tournament/format/schedule';
import { defaultPresetPairs, isPresetBracket, presetPairs, presetPairsProblem, presetTieCodes, qualifierSlots } from '@/lib/tournament/format/resolve';
import { drawCommand, saveFormat } from '../live/commands';
import { ALL_TIEBREAKERS, FORMAT_TYPE_LABEL, TIEBREAKER_LABEL, codeTitle, errorText, formatSummary, sourceLabel } from '../bracket/labels';
import {
  cleanFormat,
  firstMatchDay,
  formatLocks,
  halvesText,
  moveTiebreaker,
  nextMatchDay,
  potCount,
  potIndexById,
  potsFrom,
  potsProblem,
  toggleTiebreaker,
} from './formatEdit';

const Caption: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <span className={`flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted mb-1.5 leading-[1.15] ${className}`}>{children}</span>
);

/** Segmented choice (radio group on tf-seg). */
function Seg<T extends string | number>({
  label,
  value,
  options,
  onChange,
  disabled,
  testId,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
  disabled?: boolean;
  testId?: string;
}) {
  return (
    <div className="min-w-0">
      <Caption>
        {label}
        {disabled && <Lock className="h-3 w-3" aria-label="locked" />}
      </Caption>
      <div className="tf-seg flex-wrap" role="radiogroup" aria-label={label} data-testid={testId}>
        {options.map(([v, text]) => (
          <button
            key={String(v)}
            type="button"
            role="radio"
            aria-checked={value === v}
            aria-pressed={value === v}
            className="tf-seg-btn"
            disabled={disabled}
            onClick={() => onChange(v)}
          >
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

const Num: React.FC<{ label: string; value: number; onChange: (n: number) => void; min?: number; max?: number; disabled?: boolean; suffix?: string; testId?: string }> = ({
  label,
  value,
  onChange,
  min,
  max,
  disabled,
  suffix,
  testId,
}) => (
  <label className="block min-w-0">
    <Caption>
      {label}
      {disabled && <Lock className="h-3 w-3" aria-label="locked" />}
    </Caption>
    <span className="flex items-center gap-1.5">
      <input
        type="number"
        min={min}
        max={max}
        value={Number.isFinite(value) ? value : ''}
        disabled={disabled}
        onChange={e => onChange(e.target.value === '' ? NaN : Number(e.target.value))}
        className="tf-input w-full font-mono tabular-nums"
        data-testid={testId}
      />
      {suffix && <span className="shrink-0 text-xs text-muted">{suffix}</span>}
    </span>
  </label>
);

const Toggle: React.FC<{ label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; testId?: string }> = ({
  label,
  hint,
  checked,
  onChange,
  disabled,
  testId,
}) => (
  <label className={`flex items-start gap-2.5 ${disabled ? 'opacity-60' : 'cursor-pointer'}`}>
    <input type="checkbox" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-[var(--accent)]" data-testid={testId} />
    <span className="min-w-0">
      <span className="flex items-center gap-1.5 text-sm font-semibold text-ink">
        {label}
        {disabled && <Lock className="h-3 w-3 text-muted" aria-label="locked" />}
      </span>
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </span>
  </label>
);

const Group: React.FC<{ title: string; note?: string | null; children: React.ReactNode }> = ({ title, note, children }) => (
  <fieldset className="min-w-0 space-y-3.5 border-t border-line pt-3">
    <legend className="pr-2 font-display text-xs font-bold uppercase tracking-wider text-ink">{title}</legend>
    {note && <p className="text-xs text-warn">{note}</p>}
    {children}
  </fieldset>
);

/**
 * Settings: the tournament format (docs/design/TOURNAMENT_FORMAT.md section 1). Type, groups,
 * qualifiers, legs, losers' final, bracket, seeding (manual pots), tiebreakers, level knockout
 * match, points and the schedule; a one-line live summary. Saved with `saveFormat`. Structure is
 * locked once the group draw started; the knockout fields once the knockout draw started (a preset
 * bracket's once the knockout has its teams; a change in the group stage rebuilds its fixtures).
 *
 * Schedule: the match days (windows the whole tournament is planned into,
 * src/lib/tournament/format/schedule.ts) with a live preview of the plan ("16 matches · 10 min ·
 * 3 min breaks · Sun 13 Dec 18:00–21:50") and why it does not fit; without match days, one run
 * from the first kick-off (the classic schedule). Once fixtures exist, "Re-time unplayed fixtures"
 * (op fixtures_retime) puts them on the saved schedule.
 */
export const FormatSection: React.FC<{
  tournamentId: string;
  initial: FormatConfig;
  stage: TournamentStage;
  teams: Pick<Team, 'id' | 'name'>[];
  settings: TournamentSettings;
  /** The tournament's date and times prefill the first match day. */
  tournament?: { tournament_date?: string | null; start_time?: string | null; end_time?: string | null } | null;
  onSaved: () => Promise<void> | void;
}> = ({ tournamentId, initial, stage, teams, settings, tournament, onSaved }) => {
  const [draft, setDraft] = useState<FormatConfig>(initial);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const initialKey = JSON.stringify(initial);
  useEffect(() => setDraft(initial), [initialKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const locks = formatLocks(stage);
  const teamCount = teams.length || settings.max_teams || 8;
  const set = (patch: Partial<FormatConfig>) => {
    setSaved(false);
    setDraft(d => ({ ...d, ...patch }));
  };
  const setSchedule = (patch: Partial<FormatConfig['schedule']>) => set({ schedule: { ...draft.schedule, ...patch } });
  const dirty = JSON.stringify(draft) !== initialKey;
  const gk = draft.type === 'groups_knockout';
  const hasKnockout = draft.type !== 'league';

  // Manual pots.
  const teamIds = useMemo(() => teams.map(t => t.id), [teams]);
  const pots = potCount(teams.length, draft.groups);
  const potOf = potIndexById(draft.manualPots);
  const potsIssue = gk && draft.seeding === 'manual' ? potsProblem(potsFrom(potOf, teamIds, pots), teamIds, draft.groups) : null;
  const setPot = (teamId: string, pot: number) => set({ manualPots: potsFrom({ ...potOf, [teamId]: pot }, teamIds, pots) });

  const save = async () => {
    try {
      setSaving(true);
      setProblem(null);
      const clean = cleanFormat(draft, teamCount);
      await saveFormat(tournamentId, clean);
      // Group stage: a preset bracket's knockout fixtures follow the saved pairs (made, rebuilt or
      // removed, op knockout_sync), so the fixture list is whole straight away; other kick-offs stay.
      const ko = (f: FormatConfig) => JSON.stringify([isPresetBracket(f), isPresetBracket(f) ? presetPairs(f) : null, f.thirdPlace]);
      if (stage === 'group_stage' && ko(clean) !== ko(initial)) {
        const r = await drawCommand(tournamentId, 'knockout_sync');
        if (typeof r.warning === 'string' && r.warning) setProblem(`Saved, but the fixtures do not fit: ${r.warning}`);
      }
      setDraft(clean);
      setSaved(true);
      await onSaved();
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setSaving(false);
    }
  };

  // Preset bracket: the first-round pairs (default the crossover), one row per tie.
  const preset = gk && draft.bracket === 'preset';
  const pairs = preset ? presetPairs(draft) : [];
  const tieCodes = preset ? presetTieCodes(draft) : [];
  const slotOptions = preset ? qualifierSlots(draft) : [];
  const pairsIssue = preset ? presetPairsProblem(draft) : null;
  const setPairSide = (tie: number, side: 0 | 1, slot: string) =>
    set({ presetPairs: pairs.map((p, i) => (i === tie ? ((side === 0 ? [slot, p[1]] : [p[0], slot]) as [string, string]) : p)) });

  const excluded = ALL_TIEBREAKERS.filter(t => !draft.tiebreakers.includes(t));

  // Match days and the plan preview (venue time: the saved offset, else this browser's).
  const days = draft.schedule.days ?? [];
  const setDays = (next: MatchDay[]) => setSchedule({ days: next });
  const setDay = (i: number, patch: Partial<MatchDay>) => setDays(days.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const first = firstMatchDay(tournament, draft.schedule.start);
  const fit = (draft.schedule.breakMode ?? 'fit') === 'fit';
  const previewFormat = useMemo(() => {
    const clean = cleanFormat(draft, teamCount);
    return { ...clean, schedule: { ...clean.schedule, utcOffsetMinutes: clean.schedule.utcOffsetMinutes ?? -new Date().getTimezoneOffset() } };
  }, [draft, teamCount]);
  const plan = useMemo(() => (days.length ? planTournament({ format: previewFormat, teamCount }) : null), [previewFormat, teamCount, days.length]);
  const preview = plan ? planSummary(plan, previewFormat) : '';

  const [retiming, setRetiming] = useState(false);
  const [retimeNote, setRetimeNote] = useState<string | null>(null);
  const retime = async () => {
    try {
      setRetiming(true);
      setProblem(null);
      const r = await drawCommand(tournamentId, 'fixtures_retime');
      const n = typeof r.retimed === 'number' ? r.retimed : 0;
      setRetimeNote(`${n === 0 ? 'Every unplayed fixture is already on the schedule.' : `${n} fixture${n === 1 ? '' : 's'} re-timed.`}${r.warning ? ` ${r.warning}` : ''}`);
      await onSaved();
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setRetiming(false);
    }
  };

  return (
    <section className="tf-panel" data-testid="settings-format">
      <header className="tf-panel-head flex items-center justify-between gap-3">
        <h2 className="font-display text-sm font-bold uppercase tracking-wider">Format & schedule</h2>
        <span className="font-mono text-[11px] text-muted">05</span>
      </header>
      <div className="space-y-4 p-4 sm:p-5">
        <p className="font-display text-base font-bold text-ink sm:text-lg" data-testid="format-summary" aria-live="polite">
          {formatSummary(draft, teamCount)}
        </p>
        {locks.structure && (
          <p className="text-xs text-muted">
            <Lock className="mr-1 inline h-3 w-3" />
            The {stage === 'group_draw' ? 'group draw has started' : 'draw has been made'}: the structure is fixed{locks.knockout ? ', and so is the knockout bracket' : ''}. Reset the
            group draw (before any match) to change it.
          </p>
        )}

        <div className="grid grid-cols-1 gap-x-8 gap-y-5 lg:grid-cols-2">
          <div className="space-y-5">
            <Group title="Structure">
              <Seg<FormatType>
                label="Type"
                value={draft.type}
                options={(['groups_knockout', 'knockout', 'league'] as FormatType[]).map(t => [t, FORMAT_TYPE_LABEL[t]])}
                onChange={type => set({ type })}
                disabled={locks.structure}
                testId="format-type"
              />
              {gk && (
                <div className="grid grid-cols-2 gap-3">
                  <Num label="Groups" min={1} max={8} value={draft.groups} onChange={groups => set({ groups })} disabled={locks.structure} testId="format-groups" />
                  <Num label="Go through per group" min={1} max={8} value={draft.advancePerGroup} onChange={advancePerGroup => set({ advancePerGroup })} disabled={locks.structure} />
                </div>
              )}
              {draft.type !== 'knockout' && (
                <Seg<1 | 2>
                  label={gk ? 'Group matches' : 'Matches'}
                  value={draft.legs}
                  options={[
                    [1, 'Play each once'],
                    [2, 'Home and away'],
                  ]}
                  onChange={legs => set({ legs })}
                  disabled={locks.structure}
                />
              )}
              {gk && (
                <Seg<PotSeeding>
                  label="Seeding for the group draw"
                  value={draft.seeding}
                  options={[
                    ['random', 'Random'],
                    ['auction_spend', 'By auction spend'],
                    ['manual', 'Manual pots'],
                  ]}
                  onChange={seeding => set({ seeding })}
                  disabled={locks.structure}
                  testId="format-seeding"
                />
              )}
              {gk && draft.seeding === 'manual' && (
                <div className="space-y-2" data-testid="manual-pots">
                  <p className="text-xs text-muted">
                    {pots} pots of {draft.groups} (one team of each pot per group, pot 1 drawn first).
                  </p>
                  <ul className="max-h-64 overflow-y-auto rounded-card-sm border border-line">
                    {teams.map(t => (
                      <li key={t.id} className="flex items-center gap-2 border-b border-line px-2.5 py-1.5 text-[13px] last:border-b-0">
                        <span className="min-w-0 flex-1 truncate">{t.name}</span>
                        <select
                          value={potOf[t.id] ?? ''}
                          disabled={locks.structure}
                          onChange={e => setPot(t.id, e.target.value === '' ? -1 : Number(e.target.value))}
                          className="tf-input !py-1 text-xs"
                          aria-label={`Pot for ${t.name}`}
                        >
                          <option value="">No pot</option>
                          {Array.from({ length: pots }, (_, i) => (
                            <option key={i} value={i}>
                              Pot {i + 1}
                            </option>
                          ))}
                        </select>
                      </li>
                    ))}
                    {teams.length === 0 && <li className="px-2.5 py-2 text-muted">Add teams first.</li>}
                  </ul>
                  {potsIssue && <p className="text-xs text-warn">{potsIssue}</p>}
                </div>
              )}
            </Group>

            {hasKnockout && (
              <Group title="Knockout">
                {gk && (
                  <Seg<BracketMode>
                    label="Pairings"
                    value={draft.bracket}
                    options={[
                      ['drawn', 'Drawn live'],
                      ['fixed', 'Fixed crossover · A1 v B2'],
                      ['preset', 'Preset pairs · no knockout draw'],
                    ]}
                    onChange={bracket => set({ bracket })}
                    disabled={locks.knockout}
                    testId="format-bracket"
                  />
                )}
                {preset && (
                  <div className="space-y-2" data-testid="preset-pairs">
                    <p className="text-xs text-muted">
                      The whole fixture list is made when the group draw finishes; these ties fill in from the final tables when the last group match is
                      finalised.
                    </p>
                    {!pairsIssue?.startsWith('Preset pairs need') && (
                      <ul className="rounded-card-sm border border-line">
                        {tieCodes.map((code, i) => (
                          <li key={code} className="flex flex-wrap items-center gap-2 border-b border-line px-2.5 py-1.5 text-[13px] last:border-b-0" data-testid="preset-pair">
                            <span className="w-24 shrink-0 font-semibold">{codeTitle(code)}</span>
                            {([0, 1] as const).map(side => (
                              <React.Fragment key={side}>
                                {side === 1 && <span className="text-muted">v</span>}
                                <select
                                  value={pairs[i]?.[side] ?? ''}
                                  disabled={locks.knockout}
                                  onChange={e => setPairSide(i, side, e.target.value)}
                                  className="tf-input min-w-0 flex-1 !py-1 text-xs"
                                  aria-label={`${codeTitle(code)} ${side === 0 ? 'home' : 'away'}`}
                                  data-testid={`preset-${code}-${side === 0 ? 'home' : 'away'}`}
                                >
                                  {slotOptions.map(slot => (
                                    <option key={slot} value={slot}>
                                      {sourceLabel(slot)}
                                    </option>
                                  ))}
                                </select>
                              </React.Fragment>
                            ))}
                          </li>
                        ))}
                      </ul>
                    )}
                    {pairsIssue && <p className="text-xs text-warn">{pairsIssue}</p>}
                    {!locks.knockout && draft.presetPairs?.length ? (
                      <button type="button" className="text-xs underline underline-offset-4" onClick={() => set({ presetPairs: defaultPresetPairs(draft) })}>
                        Back to the crossover
                      </button>
                    ) : null}
                  </div>
                )}
                {gk && draft.bracket === 'drawn' && (
                  <Toggle
                    label="Avoid same group"
                    hint="A group winner never meets a team from its own group in the first knockout round."
                    checked={draft.avoidSameGroup}
                    onChange={avoidSameGroup => set({ avoidSameGroup })}
                    disabled={locks.knockout}
                  />
                )}
                <Toggle
                  label="Losers’ final"
                  hint="The semi-final losers play for third place."
                  checked={draft.thirdPlace}
                  onChange={thirdPlace => set({ thirdPlace })}
                  disabled={locks.knockout}
                  testId="format-third"
                />
                <Seg<KnockoutDecider>
                  label="Level knockout match"
                  value={draft.knockoutDecider}
                  options={[
                    ['penalties', 'Penalties'],
                    ['extra_time_then_penalties', 'Short extra time, then penalties'],
                  ]}
                  onChange={knockoutDecider => set({ knockoutDecider })}
                />
              </Group>
            )}
          </div>

          <div className="space-y-5">
            <Group title="Ranking" note={locks.rankingWarn ? 'Changing these recalculates the tables in play.' : null}>
              <div className="grid grid-cols-3 gap-3">
                <Num label="Win" min={0} max={10} value={draft.points.win} onChange={win => set({ points: { ...draft.points, win } })} suffix="pts" />
                <Num label="Draw" min={0} max={10} value={draft.points.draw} onChange={draw => set({ points: { ...draft.points, draw } })} suffix="pts" />
                <Num label="Loss" min={0} max={10} value={draft.points.loss} onChange={loss => set({ points: { ...draft.points, loss } })} suffix="pts" />
              </div>
              <div>
                <Caption>Level on points? In this order</Caption>
                <ol className="rounded-card-sm border border-line" data-testid="tiebreakers">
                  {draft.tiebreakers.map((t, i) => (
                    <li key={t} className="flex items-center gap-2 border-b border-line px-2.5 py-1 text-[13px] last:border-b-0">
                      <span className="w-5 font-mono text-xs tabular-nums text-muted">{i + 1}</span>
                      <span className="min-w-0 flex-1 truncate">{TIEBREAKER_LABEL[t]}</span>
                      {t !== 'lots' ? (
                        <>
                          <button
                            type="button"
                            className="tf-btn tf-btn-quiet tf-btn-sm !h-7 !px-1.5"
                            disabled={i === 0}
                            onClick={() => set({ tiebreakers: moveTiebreaker(draft.tiebreakers, i, -1) })}
                            aria-label={`Move ${TIEBREAKER_LABEL[t]} up`}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            className="tf-btn tf-btn-quiet tf-btn-sm !h-7 !px-1.5"
                            disabled={draft.tiebreakers[i + 1] == null || draft.tiebreakers[i + 1] === 'lots'}
                            onClick={() => set({ tiebreakers: moveTiebreaker(draft.tiebreakers, i, 1) })}
                            aria-label={`Move ${TIEBREAKER_LABEL[t]} down`}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            className="tf-btn tf-btn-quiet tf-btn-sm !h-7 !px-1.5"
                            onClick={() => set({ tiebreakers: toggleTiebreaker(draft.tiebreakers, t) })}
                            aria-label={`Remove ${TIEBREAKER_LABEL[t]}`}
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </>
                      ) : (
                        <span className="font-mono text-[10.5px] text-muted">always last</span>
                      )}
                    </li>
                  ))}
                </ol>
                {excluded.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {excluded.map(t => (
                      <button
                        key={t}
                        type="button"
                        className="tf-btn tf-btn-quiet tf-btn-sm inline-flex !h-7 items-center gap-1 text-[11px]"
                        onClick={() => set({ tiebreakers: toggleTiebreaker(draft.tiebreakers, t) })}
                      >
                        <Plus className="h-3 w-3" />
                        {TIEBREAKER_LABEL[t]}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </Group>

            <Group
              title="Schedule"
              note={locks.scheduleWarn ? (locks.retime ? 'Changes apply to new fixtures; re-time the unplayed ones below after saving.' : 'Changes apply to fixtures generated from now on.') : null}
            >
              <div data-testid="format-days">
                <Caption>Match days</Caption>
                {days.length > 0 ? (
                  <ul className="space-y-2">
                    {days.map((d, i) => (
                      <li key={i} className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_auto] items-center gap-2" data-testid="format-day">
                        <input
                          type="date"
                          value={d.date}
                          onChange={e => setDay(i, { date: e.target.value })}
                          className="tf-input w-full font-mono"
                          aria-label={`Match day ${i + 1} date`}
                          data-testid={`format-day-date-${i}`}
                        />
                        <input
                          type="time"
                          value={d.start}
                          onChange={e => setDay(i, { start: e.target.value })}
                          className="tf-input w-full font-mono"
                          aria-label={`Match day ${i + 1} from`}
                          data-testid={`format-day-start-${i}`}
                        />
                        <input
                          type="time"
                          value={d.end}
                          onChange={e => setDay(i, { end: e.target.value })}
                          className="tf-input w-full font-mono"
                          aria-label={`Match day ${i + 1} to`}
                          data-testid={`format-day-end-${i}`}
                        />
                        <button
                          type="button"
                          className="tf-btn tf-btn-quiet tf-btn-sm !h-9 !px-2"
                          onClick={() => setDays(days.filter((_, j) => j !== i))}
                          aria-label={`Remove match day ${i + 1}`}
                          data-testid={`format-day-remove-${i}`}
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-muted">None: every match one after another from the first kick-off. Add the days (and hours) you have the pitch, and the whole tournament is planned into them.</p>
                )}
                <button
                  type="button"
                  className="tf-btn tf-btn-quiet tf-btn-sm mt-2 inline-flex items-center gap-1.5 text-xs"
                  onClick={() => setDays([...days, days.length ? nextMatchDay(days, first) : first])}
                  data-testid="format-day-add"
                >
                  <CalendarPlus className="h-3.5 w-3.5" />
                  {days.length ? 'Add a day' : 'Add a match day'}
                </button>
              </div>
              {!days.length && (
                <label className="block">
                  <Caption>First kick-off</Caption>
                  <input
                    type="datetime-local"
                    value={draft.schedule.start ?? ''}
                    onChange={e => setSchedule({ start: e.target.value || null })}
                    className="tf-input w-full font-mono"
                    data-testid="format-start"
                  />
                  <span className="mt-1 block text-[11px] text-muted">Empty: the tournament date and start time.</span>
                </label>
              )}
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Num label="Pitches" min={1} max={8} value={draft.schedule.pitches} onChange={pitches => setSchedule({ pitches })} testId="format-pitches" />
                <div className="min-w-0">
                  <Num label="Match" min={5} max={120} value={draft.schedule.matchMinutes} onChange={matchMinutes => setSchedule({ matchMinutes })} suffix="min" testId="format-match-minutes" />
                  <span className="mt-1 block text-[11px] text-muted" data-testid="format-halves">
                    {halvesText(draft.schedule.matchMinutes)}
                  </span>
                </div>
                {(!days.length || !fit) && (
                  <Num label="Break" min={0} max={60} value={draft.schedule.breakMinutes} onChange={breakMinutes => setSchedule({ breakMinutes })} suffix="min" testId="format-break" />
                )}
                <Num label="Rest (slots)" min={0} max={5} value={draft.schedule.minRestSlots} onChange={minRestSlots => setSchedule({ minRestSlots })} />
              </div>
              {days.length > 0 && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Seg<BreakMode>
                    label="Breaks"
                    value={draft.schedule.breakMode ?? 'fit'}
                    options={[
                      ['fit', 'Fit to the time'],
                      ['fixed', 'Fixed'],
                    ]}
                    onChange={breakMode => setSchedule({ breakMode })}
                    testId="format-break-mode"
                  />
                  {gk && (
                    <Num
                      label={preset ? 'Gap before the knockouts' : 'Knockout draw gap'}
                      min={0}
                      max={240}
                      value={draft.schedule.knockoutGapMinutes ?? DEFAULT_KNOCKOUT_GAP_MINUTES}
                      onChange={knockoutGapMinutes => setSchedule({ knockoutGapMinutes })}
                      suffix="min"
                      testId="format-gap"
                    />
                  )}
                </div>
              )}
              {plan && (
                <div className="space-y-1" aria-live="polite">
                  {preview && (
                    <p className="flex items-center gap-1.5 font-mono text-[12.5px] text-ink" data-testid="format-plan">
                      <Clock className="h-3.5 w-3.5 shrink-0 text-muted" />
                      {preview}
                    </p>
                  )}
                  {plan.problem && (
                    <p className="text-xs text-warn" data-testid="format-plan-problem">
                      {plan.problem}
                    </p>
                  )}
                </div>
              )}
              {draft.schedule.pitches > 1 && Number.isFinite(draft.schedule.pitches) && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {Array.from({ length: Math.min(8, Math.max(1, draft.schedule.pitches)) }, (_, i) => (
                    <label key={i} className="block">
                      <Caption>Pitch {i + 1}</Caption>
                      <input
                        type="text"
                        value={draft.schedule.pitchNames?.[i] ?? ''}
                        placeholder={`Turf ${i + 1}`}
                        onChange={e => {
                          const names = Array.from({ length: draft.schedule.pitches }, (_, j) => draft.schedule.pitchNames?.[j] ?? '');
                          names[i] = e.target.value;
                          setSchedule({ pitchNames: names });
                        }}
                        className="tf-input w-full"
                      />
                    </label>
                  ))}
                </div>
              )}
              {locks.retime && (
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  <Button type="button" variant="ghost" onClick={() => void retime()} isLoading={retiming} disabled={dirty || retiming} data-testid="format-retime">
                    <Clock className="h-4 w-4" />
                    Re-time unplayed fixtures
                  </Button>
                  <span className="min-w-0 flex-1 text-[11px] text-muted" data-testid="format-retime-note">
                    {dirty ? 'Save first.' : retimeNote ?? 'Puts every fixture not played yet on the saved schedule.'}
                  </span>
                </div>
              )}
            </Group>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 border-t border-line pt-3">
          {problem && (
            <p className="mr-auto text-sm text-bad" role="alert" data-testid="format-error">
              {problem}
            </p>
          )}
          {!problem && saved && !dirty && <p className="mr-auto text-sm text-good">Format saved.</p>}
          {dirty && (
            <Button type="button" variant="ghost" onClick={() => setDraft(initial)} disabled={saving}>
              Discard
            </Button>
          )}
          <Button type="button" variant="primary" onClick={() => void save()} isLoading={saving} disabled={!dirty || potsIssue != null} data-testid="format-save">
            <Save className="h-4 w-4" />
            Save format
          </Button>
        </div>
      </div>
    </section>
  );
};
