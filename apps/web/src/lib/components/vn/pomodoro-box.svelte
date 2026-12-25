<script lang="ts">
  /**
   * /hook's pomodoro timer: a break pauses the session (its lines aren't logged or timed), the next
   * focus resumes it. The session's own Pause stops a focus's clock, its Resume ends a break early.
   * The lengths stay on this computer (`hookPomodoro$`). Not upstream.
   */
  import PointBox from '$lib/components/point-box.svelte';
  import {
    clock,
    hookPomodoro$,
    hookPomodoroSound$,
    type PomodoroLengths,
    type PomodoroTimer
  } from '$lib/data/vn/texthooker';
  import { onDestroy, untrack } from 'svelte';

  interface Props {
    /** The page's clock, a tick a second */
    now: number;
    paused: boolean;
    /** The page's, which keeps it while another page is open: its clock runs on meanwhile */
    timer: PomodoroTimer;
    onpause: (paused: boolean) => void;
    onnotice: (text: string) => void;
  }

  let { now, paused, timer = $bindable(), onpause, onnotice }: Props = $props();
  let editing = $state(false);
  let audio: AudioContext | undefined;

  const lengths = $derived($hookPomodoro$);
  const labels = { off: 'Not running', focus: 'Focus', break: 'Break', long: 'Long break' };
  const fields: { key: keyof PomodoroLengths; label: string; max: number }[] = [
    { key: 'focus', label: 'Focus (minutes)', max: 240 },
    { key: 'break', label: 'Break (minutes)', max: 240 },
    { key: 'long', label: 'Long break (minutes)', max: 240 },
    { key: 'every', label: 'Focuses until a long break', max: 20 }
  ];
  const remaining = $derived(
    timer.phase === 'off'
      ? lengths.focus * 60
      : Math.ceil(
          (timer.endsAt === undefined ? timer.left : Math.max(0, timer.endsAt - now)) / 1000
        )
  );

  function begin(next: 'focus' | 'break' | 'long') {
    timer.phase = next;
    timer.endsAt = Date.now() + lengths[next] * 60_000;
    onpause(next !== 'focus');
  }

  /** Browsers only let a page make sound from a click on: called on Start and on the switch. */
  function readySound() {
    if (!$hookPomodoroSound$) return;
    audio ??= new AudioContext();
    audio.resume().catch(() => {});
  }

  /** Two soft notes: up for a focus, down for a break. */
  function chime(up: boolean) {
    if (!audio || !$hookPomodoroSound$) return;
    for (const [index, pitch] of (up ? [660, 880] : [880, 660]).entries()) {
      const at = audio.currentTime + 0.05 + index * 0.25;
      const tone = audio.createOscillator();
      const volume = audio.createGain();

      tone.frequency.value = pitch;
      volume.gain.setValueAtTime(0, at);
      volume.gain.linearRampToValueAtTime(0.25, at + 0.02);
      volume.gain.exponentialRampToValueAtTime(0.001, at + 0.6);
      tone.connect(volume).connect(audio.destination);
      tone.start(at);
      tone.stop(at + 0.6);
    }
  }

  function setSound(on: boolean) {
    hookPomodoroSound$.next(on);
    readySound();
    chime(true);
  }

  // A timer kept from before the page was left needs its sound again.
  const running = $derived(timer.phase !== 'off');

  $effect(() => {
    if (running) untrack(readySound);
  });

  onDestroy(() => audio?.close());

  function start() {
    readySound();
    timer.focusesDone = 0;
    begin('focus');
  }

  function stop() {
    const onBreak = timer.phase === 'break' || timer.phase === 'long';

    timer.phase = 'off';
    timer.endsAt = undefined;
    if (onBreak) onpause(false);
  }

  function advance() {
    if (timer.phase !== 'focus') {
      begin('focus');
      return;
    }
    timer.focusesDone += 1;
    begin(timer.focusesDone % lengths.every ? 'break' : 'long');
  }

  /**
   * Moves on when the phase is over. Also called before a line is counted: browsers slow the page's
   * clock down to once a minute behind a game.
   */
  export function check() {
    if (timer.phase === 'off' || timer.endsAt === undefined || Date.now() < timer.endsAt) return;
    advance();
    chime(timer.phase === 'focus');
    onnotice(
      timer.phase === 'focus'
        ? 'Break over: the session goes on.'
        : `Time for a ${timer.phase === 'long' ? 'long break' : 'break'} (${lengths[timer.phase as 'break' | 'long']} min): the session is paused.`
    );
  }

  $effect(() => {
    void now;
    untrack(check);
  });

  // The session's own Pause and Resume.
  $effect(() => {
    const isPaused = paused;

    untrack(() => {
      if (timer.phase === 'focus') {
        if (isPaused && timer.endsAt !== undefined) {
          timer.left = Math.max(0, timer.endsAt - Date.now());
          timer.endsAt = undefined;
        } else if (!isPaused && timer.endsAt === undefined) timer.endsAt = Date.now() + timer.left;
      } else if (timer.phase !== 'off' && !isPaused) begin('focus');
    });
  });

  function setLength(key: keyof PomodoroLengths, max: number, input: HTMLInputElement) {
    const value = Math.round(input.valueAsNumber);

    if (value >= 1) hookPomodoro$.next({ ...lengths, [key]: Math.min(max, value) });
    input.value = `${hookPomodoro$.getValue()[key]}`;
  }
</script>

<PointBox label="Pomodoro" figure={clock(remaining)}>
  <p class="pomodoro-note" role="status">
    {labels[timer.phase]}{timer.phase === 'focus' && paused ? ', paused' : ''}{timer.phase === 'off'
      ? ''
      : ` · ${timer.focusesDone} done`}
  </p>
  <div class="pomodoro-row">
    {#if timer.phase === 'off'}
      <button type="button" class="app-button app-button-primary" onclick={start}>Start</button>
    {:else}
      <button type="button" class="app-button" onclick={advance}>
        {timer.phase === 'focus' ? 'Take the break now' : 'End the break'}
      </button>
      <button type="button" class="app-button app-button-quiet" onclick={stop}>Stop</button>
    {/if}
    <button
      type="button"
      class="app-button app-button-quiet"
      aria-expanded={editing}
      onclick={() => (editing = !editing)}
    >
      Settings
    </button>
  </div>
  {#if editing}
    <div class="pomodoro-fields">
      {#each fields as { key, label, max } (key)}
        <label>
          {label}
          <input
            class="app-input"
            type="number"
            min="1"
            {max}
            value={lengths[key]}
            onchange={(event) => setLength(key, max, event.currentTarget)}
          />
        </label>
      {/each}
    </div>
    <label class="pomodoro-sound">
      <input
        type="checkbox"
        checked={$hookPomodoroSound$}
        onchange={(event) => setSound(event.currentTarget.checked)}
      />
      Play a sound when a focus or break ends
    </label>
    {#if timer.phase !== 'off'}
      <p class="pomodoro-note">A change counts from the next focus or break.</p>
    {/if}
  {/if}
</PointBox>

<style>
  .pomodoro-note {
    margin-top: 0.5rem;
    color: var(--app-muted-fg);
    font-size: var(--type-small);
  }

  .pomodoro-row {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
    margin-top: 0.75rem;
  }

  .pomodoro-fields {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(9rem, 1fr));
    align-items: end;
    gap: 0.75rem;
    margin-top: 0.75rem;
    font-size: var(--type-small);
  }

  .pomodoro-sound {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    margin-top: 0.75rem;
    font-size: var(--type-small);
  }

  .pomodoro-fields .app-input {
    width: 100%;
  }
</style>
