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
    type PomodoroLengths
  } from '$lib/data/vn/texthooker';
  import { onDestroy, untrack } from 'svelte';

  interface Props {
    /** The page's clock, a tick a second */
    now: number;
    paused: boolean;
    onpause: (paused: boolean) => void;
    onnotice: (text: string) => void;
  }

  let { now, paused, onpause, onnotice }: Props = $props();
  let phase = $state<'off' | 'focus' | 'break' | 'long'>('off');
  /** When the phase ends; undefined while a focus is paused, with `left` ms to go */
  let endsAt = $state<number>();
  let left = $state(0);
  let focusesDone = $state(0);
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
    phase === 'off'
      ? lengths.focus * 60
      : Math.ceil((endsAt === undefined ? left : Math.max(0, endsAt - now)) / 1000)
  );

  function begin(next: 'focus' | 'break' | 'long') {
    phase = next;
    endsAt = Date.now() + lengths[next] * 60_000;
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

  onDestroy(() => audio?.close());

  function start() {
    readySound();
    focusesDone = 0;
    begin('focus');
  }

  function stop() {
    const onBreak = phase === 'break' || phase === 'long';

    phase = 'off';
    endsAt = undefined;
    if (onBreak) onpause(false);
  }

  function advance() {
    if (phase !== 'focus') {
      begin('focus');
      return;
    }
    focusesDone += 1;
    begin(focusesDone % lengths.every ? 'break' : 'long');
  }

  /**
   * Moves on when the phase is over. Also called before a line is counted: browsers slow the page's
   * clock down to once a minute behind a game.
   */
  export function check() {
    if (phase === 'off' || endsAt === undefined || Date.now() < endsAt) return;
    advance();
    chime(phase === 'focus');
    onnotice(
      phase === 'focus'
        ? 'Break over: the session goes on.'
        : `Time for a ${phase === 'long' ? 'long break' : 'break'} (${lengths[phase as 'break' | 'long']} min): the session is paused.`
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
      if (phase === 'focus') {
        if (isPaused && endsAt !== undefined) {
          left = Math.max(0, endsAt - Date.now());
          endsAt = undefined;
        } else if (!isPaused && endsAt === undefined) endsAt = Date.now() + left;
      } else if (phase !== 'off' && !isPaused) begin('focus');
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
    {labels[phase]}{phase === 'focus' && paused ? ', paused' : ''}{phase === 'off'
      ? ''
      : ` · ${focusesDone} done`}
  </p>
  <div class="pomodoro-row">
    {#if phase === 'off'}
      <button type="button" class="app-button app-button-primary" onclick={start}>Start</button>
    {:else}
      <button type="button" class="app-button" onclick={advance}>
        {phase === 'focus' ? 'Take the break now' : 'End the break'}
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
    {#if phase !== 'off'}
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
