<script lang="ts">
  import { onMount } from 'svelte';
  import { get } from 'svelte/store';
  import { browser } from '$app/environment';
  import { MessageSquare, Paperclip, CheckSquare, ShieldCheck, Images } from 'lucide-svelte';
  import Chip from './ui/Chip.svelte';
  import Avatar from './Avatar.svelte';
  import CardMenu from './CardMenu.svelte';
  import { definitions, identities, currentProject, recentlyChanged } from '$lib/stores/board';
  import { Check } from 'lucide-svelte';
  import { localMarks, incomingMarks, syncMode, syncBusy, taken, takeChange, phrase } from '$lib/stores/sync';
  import { searchMatches, searchTerms, jumpTarget, highlight } from '$lib/stores/search';
  import Markdown from './Markdown.svelte';
  import { mediaUrl } from '$lib/api';
  import { labelColorFor, priorityColor, mediaKind } from '$lib/utils';
  import type { Attachment, Ticket } from '$lib/types';

  let { ticket, onopen }: { ticket: Ticket; onopen: (t: Ticket) => void } = $props();

  const reduced = browser && matchMedia('(prefers-reduced-motion: reduce)').matches;

  let dot = $derived(priorityColor(ticket.priority));
  // Checklist progress for the compact badge (only shown when there are items).
  let clTotal = $derived(ticket.checklist?.length ?? 0);
  let clDone = $derived(ticket.checklist?.filter((i) => i.done).length ?? 0);
  // Acceptance-criteria progress (reviewer gates), shown as its own badge.
  let acTotal = $derived(ticket.acceptance?.length ?? 0);
  let acDone = $derived(ticket.acceptance?.filter((i) => i.done).length ?? 0);
  // How this card just changed (drives the live-update animation).
  let change = $derived($recentlyChanged.get(ticket.id));
  // Search: where this card matched, and the highlighted segments - computed
  // only for cards that matched in their title / labels (on a big board most
  // cards are hidden by a search, and re-highlighting them all per keystroke
  // was the bulk of its cost).
  let match = $derived($searchMatches?.get(ticket.id));
  let titleSegs = $derived(match?.title ? highlight(ticket.title, $searchTerms) : null);
  let labelSegs = $derived(
    match?.labels ? ticket.labels.map((l) => highlight(l, $searchTerms)) : null
  );
  let jumped = $derived($jumpTarget === ticket.id);

  // Board sync: your uncommitted change to this ticket (always, subtly), or -
  // while previewing incoming changes or a past commit - what that changes on it.
  let previewing = $derived($syncMode === 'incoming' || $syncMode === 'history');
  let localMark = $derived($localMarks.get(ticket.id));
  let inMark = $derived(previewing ? $incomingMarks.get(ticket.id) : undefined);
  // The mark that styles the card now, and how loudly.
  let syncMark = $derived(previewing ? inMark : localMark);
  let loud = $derived($syncMode !== 'idle' && !!syncMark);
  let quiet = $derived($syncMode !== 'idle' && !syncMark);
  let applied = $derived($taken.has(`ticket:${ticket.id}`));
  let syncChips = $derived(
    syncMark ? [...new Set(syncMark.changes.map(phrase))].slice(0, 3) : []
  );
  let syncTitle = $derived(
    syncMark
      ? ($syncMode === 'incoming' ? 'Incoming: ' : $syncMode === 'history' ? 'In this commit: ' : 'Not committed: ') +
        syncMark.changes.map(phrase).join(' · ')
      : ''
  );

  // Title typewriter: when a card first appears because an agent/human just
  // created it, reveal the title character-by-character (as if being typed) for
  // ~1s. A freshly-created ticket is a freshly-mounted node, so we read the change
  // kind at mount and animate once; otherwise the title renders normally.
  let typing = $state(false);
  let typed = $state('');
  let caret = $state(false);
  onMount(() => {
    if (reduced || get(recentlyChanged).get(ticket.id) !== 'new') return;
    const full = ticket.title;
    typing = true;
    caret = true;
    typed = '';
    let i = 0;
    const step = Math.min(45, Math.max(14, 900 / Math.max(full.length, 1)));
    const iv = setInterval(() => {
      i += 1;
      typed = full.slice(0, i);
      if (i >= full.length) {
        clearInterval(iv);
        typing = false;
        setTimeout(() => (caret = false), 350);
      }
    }, step);
    return () => clearInterval(iv);
  });
  // First image attachment becomes a compact card cover, like Trello. When the
  // ticket holds more images than the one shown, the cover says how many.
  let images = $derived<Attachment[]>(
    ticket.attachments.filter((a) => mediaKind(a.mime, a.name) === 'image')
  );
  let cover = $derived<Attachment | undefined>(images[0]);
  // Resolve an assignee to its identity. Identities are keyed by bare email, but
  // assignees are often stored as the full git form `Name <email>` — so fall back
  // to matching the address inside the angle brackets (else the avatar/name/kind
  // never resolve for git-human assignees).
  function identityFor(id: string) {
    const direct = $identities.find((i) => i.id === id);
    if (direct) return direct;
    const m = id.match(/<([^>]+)>/);
    return m ? $identities.find((i) => i.id === m[1]) : undefined;
  }
</script>

<div
  class="card"
  data-ticket-id={ticket.id}
  class:jumped
  class:edited={change === 'edited'}
  class:materialize={change === 'new'}
  class:floated={change === 'moved'}
  class:sync-mark={!!syncMark}
  class:sync-loud={loud}
  class:sync-quiet={quiet}
  class:sync-in={previewing && !!syncMark}
  class:sync-local={!previewing && !!syncMark}
  data-mark={syncMark?.mark}
  title={syncTitle || undefined}
  role="button"
  tabindex="0"
  onclick={() => onopen(ticket)}
  onkeydown={(e) => (e.key === 'Enter' ? onopen(ticket) : null)}
>
  <div class="card-menu"><CardMenu {ticket} /></div>

  {#if previewing && syncMark}
    {#if applied}
      <span class="sync-applied"><Check size={12} /> Applied</span>
    {:else}
      <button
        class="sync-apply"
        disabled={$syncBusy}
        title={$syncMode === 'history'
          ? 'Bring this ticket into your board as it was after this commit'
          : "Bring just this ticket's change into your board"}
        onclick={(e) => {
          e.stopPropagation();
          if (syncMark) void takeChange(syncMark.changes[0]);
        }}
        onkeydown={(e) => e.stopPropagation()}>Apply</button
      >
    {/if}
  {/if}

  {#if loud}
    <div class="sync-chips">
      {#each syncChips as c (c)}<span class="sync-chip">{c}</span>{/each}
    </div>
  {/if}

  {#if cover}
    <div class="cover">
      <img
        src={mediaUrl(cover.path, $currentProject ?? undefined)}
        alt={cover.name}
        loading="lazy"
      />
      {#if images.length > 1}
        <span class="cover-count" title="{images.length} images - open the ticket to see them all"
          ><Images size={12} /> {images.length}</span
        >
      {/if}
    </div>
  {/if}

  {#if ticket.labels.length}
    <div class="chips">
      {#each ticket.labels as label, li (label)}
        <Chip color={labelColorFor(label, $definitions.labels)}
          >{#if labelSegs}{#each labelSegs[li] as seg, i (i)}{#if seg.hit}<mark>{seg.s}</mark
                >{:else}{seg.s}{/if}{/each}{:else}{label}{/if}</Chip
        >
      {/each}
    </div>
  {/if}

  <div class="title">
    {#if ticket.priority}
      <span class="prio" style="--d:{dot}" title="Priority: {ticket.priority}"></span>
    {/if}
    <span class="ttext"
      >{#if typing}{typed}{:else if titleSegs}{#each titleSegs as seg, i (i)}{#if seg.hit}<mark
              >{seg.s}</mark
            >{:else}{seg.s}{/if}{/each}{:else}<Markdown source={ticket.title} inline />{/if}{#if caret}<span class="caret" aria-hidden="true"
        ></span>{/if}</span
    >
  </div>
  {#if match?.elsewhere}
    <div class="matched" title="The search matched this card's description, comments, people or files">
      matched in details
    </div>
  {/if}

  <div class="footer">
    <span class="tid">{ticket.id}{#if syncMark && !loud}<span class="sync-dot" aria-label={syncTitle}></span>{/if}</span>
    <div class="avatars">
      {#each ticket.assignees.slice(0, 4) as a (a)}
        <Avatar id={a} identity={identityFor(a)} size={22} />
      {/each}
      {#if ticket.assignees.length > 4}
        <span class="more">+{ticket.assignees.length - 4}</span>
      {/if}
    </div>
    <div class="counts">
      {#if clTotal}
        <span
          class="count"
          class:cl-complete={clDone === clTotal}
          title="Checklist: {clDone} of {clTotal} done"
        >
          <CheckSquare size={13} /> {clDone}/{clTotal}
        </span>
      {/if}
      {#if acTotal}
        <span
          class="count ac"
          class:ac-complete={acDone === acTotal}
          title="Acceptance criteria: {acDone} of {acTotal} met"
        >
          <ShieldCheck size={13} /> {acDone}/{acTotal}
        </span>
      {/if}
      {#if ticket.comments.length}
        <span class="count"><MessageSquare size={13} /> {ticket.comments.length}</span>
      {/if}
      {#if ticket.attachments.length}
        <span class="count"><Paperclip size={13} /> {ticket.attachments.length}</span>
      {/if}
    </div>
  </div>
</div>

<style>
  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    background: var(--wp-card);
    border: 1px solid var(--wp-border);
    border-radius: var(--wp-r-md);
    cursor: pointer;
    transition:
      background var(--wp-fast) var(--wp-ease),
      border-color var(--wp-fast) var(--wp-ease),
      box-shadow var(--wp-fast) var(--wp-ease);
  }
  /* Quick-actions meatballs, top-right; revealed on card hover (or when open). */
  .card-menu {
    position: absolute;
    top: 8px;
    right: 8px;
    z-index: 3;
  }
  .card:hover :global(.card-menu .cm-btn),
  .card:focus-within :global(.card-menu .cm-btn) {
    opacity: 1;
  }
  /* No hover on touch screens: keep the quick menu (move, labels, delete)
     visible so every action is one tap away. */
  @media (hover: none) {
    .card :global(.card-menu .cm-btn) {
      opacity: 0.75;
    }
  }
  .card:hover {
    background: var(--wp-elevated);
    box-shadow: var(--wp-shadow);
  }
  /* Live updates: three motions by how the card changed.
     - edited: a brief accent highlight (an agent/human tweaked it).
     - new: it materializes into place, as if just written (pairs with the title
       typewriter above).
     - moved: it floats in with a highlight when it lands in a new list. */
  .card.edited {
    animation: card-flash 1.8s var(--wp-ease);
  }
  .card.materialize {
    animation: card-materialize 0.5s var(--wp-ease) both;
  }
  .card.floated {
    animation: card-float 0.6s var(--wp-ease);
  }
  @keyframes card-flash {
    0% {
      border-color: var(--wp-accent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--wp-accent) 30%, transparent);
    }
    100% {
      border-color: var(--wp-border);
      box-shadow: none;
    }
  }
  @keyframes card-materialize {
    0% {
      opacity: 0;
      transform: translateY(6px) scale(0.96);
      border-color: var(--wp-accent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--wp-accent) 26%, transparent);
    }
    60% {
      opacity: 1;
      transform: translateY(0) scale(1);
    }
    100% {
      transform: none;
      border-color: var(--wp-border);
      box-shadow: none;
    }
  }
  @keyframes card-float {
    0% {
      transform: translateY(-6px);
      border-color: var(--wp-accent);
      box-shadow:
        0 8px 18px -8px color-mix(in srgb, var(--wp-accent) 45%, transparent),
        0 0 0 2px color-mix(in srgb, var(--wp-accent) 35%, transparent);
    }
    100% {
      transform: none;
      border-color: var(--wp-border);
      box-shadow: none;
    }
  }
  /* The typewriter caret while a new card's title is being "typed". */
  .caret {
    display: inline-block;
    width: 2px;
    height: 1em;
    margin-left: 1px;
    transform: translateY(2px);
    background: var(--wp-accent);
    animation: caret-blink 0.7s steps(1) infinite;
  }
  @keyframes caret-blink {
    50% {
      opacity: 0;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .card.edited,
    .card.materialize,
    .card.floated {
      animation: none;
      border-color: var(--wp-accent);
    }
    .caret {
      display: none;
    }
  }
  .cover {
    position: relative;
    margin: -12px -12px 0;
    max-height: 120px;
    overflow: hidden;
    border-radius: var(--wp-r-md) var(--wp-r-md) 0 0;
    background: var(--wp-surface);
  }
  .cover img {
    display: block;
    width: 100%;
    max-height: 120px;
    object-fit: cover;
  }
  .cover-count {
    position: absolute;
    right: 8px;
    bottom: 8px;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: var(--wp-r-pill);
    background: color-mix(in srgb, var(--wp-card) 78%, transparent);
    backdrop-filter: blur(4px);
    color: var(--wp-text);
    font-size: 11px;
    font-family: var(--wp-font-mono);
    line-height: 16px;
  }
  .prio {
    width: 8px;
    height: 8px;
    margin-top: 5px;
    border-radius: 50%;
    background: var(--d);
    flex: none;
  }
  .title {
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: 14px;
    font-weight: 500;
    letter-spacing: -0.005em;
    line-height: 1.4;
    color: var(--wp-text);
  }
  .ttext {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  .footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    min-height: 22px;
  }
  .avatars {
    display: flex;
    align-items: center;
    margin-right: auto;
  }
  .tid {
    font-family: var(--wp-font-mono);
    font-size: 11px;
    color: var(--wp-text-subtle);
    letter-spacing: 0.02em;
  }
  .card :global(mark) {
    background: color-mix(in srgb, var(--wp-accent) 35%, transparent);
    color: inherit;
    border-radius: 2px;
    padding: 0 1px;
  }
  .matched {
    align-self: flex-start;
    font-size: 11px;
    color: var(--wp-accent);
  }
  /* Quick-jump target: a steady accent ring that pulses once on arrival. */
  .card.jumped {
    border-color: var(--wp-accent);
    box-shadow: 0 0 0 3px color-mix(in srgb, var(--wp-accent) 40%, transparent);
    animation: card-jump 0.9s var(--wp-ease);
  }
  @keyframes card-jump {
    0% {
      box-shadow: 0 0 0 10px color-mix(in srgb, var(--wp-accent) 0%, transparent);
    }
    40% {
      box-shadow: 0 0 0 6px color-mix(in srgb, var(--wp-accent) 45%, transparent);
    }
    100% {
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--wp-accent) 40%, transparent);
    }
  }
  .avatars > :global(*:not(:first-child)) {
    margin-left: -6px;
  }
  .more {
    margin-left: 4px;
    font-size: 11px;
    color: var(--wp-text-subtle);
  }
  .counts {
    display: flex;
    gap: 10px;
    color: var(--wp-text-subtle);
  }
  .count {
    display: inline-flex;
    align-items: center;
    gap: 3px;
    font-size: 12px;
    font-family: var(--wp-font-mono);
  }
  /* All items checked - nudge the badge toward the accent so it reads as "done". */
  .count.cl-complete {
    color: var(--wp-accent);
  }
  /* All acceptance criteria met - reads in the criteria's own (sage) hue. */
  .count.ac-complete {
    color: #7e9b7a;
  }
  /* Board sync. Each diff kind has its color; a card carries at most one. */
  .card[data-mark='created'] {
    --sm: var(--wp-d-created);
  }
  .card[data-mark='deleted'] {
    --sm: var(--wp-d-deleted);
  }
  .card[data-mark='moved'] {
    --sm: var(--wp-d-moved);
  }
  .card[data-mark='edited'] {
    --sm: var(--wp-d-edited);
  }
  .card[data-mark='commented'] {
    --sm: var(--wp-d-commented);
  }
  .card[data-mark='checked'] {
    --sm: var(--wp-d-checked);
  }
  /* Your uncommitted change reads as a draft: a dashed outline in its kind's
     color (and a dot by the id). Committing makes it solid again. */
  .card.sync-local {
    border-style: dashed;
    border-color: color-mix(in srgb, var(--sm) 70%, var(--wp-border));
  }
  .card.sync-local.sync-loud {
    border-width: 1.5px;
    border-color: var(--sm);
  }
  .sync-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    margin-left: 6px;
    border-radius: 50%;
    vertical-align: middle;
    background: var(--sm);
  }
  /* A preview is open (incoming / a past commit): its cards stand out, the rest recede. */
  .card.sync-in {
    border-color: color-mix(in srgb, var(--sm) 70%, var(--wp-border));
    background: color-mix(in srgb, var(--sm) 7%, var(--wp-card));
    box-shadow:
      0 0 0 1px color-mix(in srgb, var(--sm) 45%, transparent),
      0 6px 18px color-mix(in srgb, var(--sm) 16%, transparent);
  }
  .card.sync-in {
    animation: sync-arrive var(--wp-slow) var(--wp-ease);
  }
  /* Apply just this card's change: shown on hover, bottom right. */
  .sync-apply {
    position: absolute;
    right: 8px;
    bottom: 8px;
    z-index: 3;
    padding: 3px 10px;
    border-radius: var(--wp-r-pill);
    border: 1px solid var(--wp-accent);
    background: var(--wp-accent);
    color: var(--wp-on-accent);
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
    opacity: 0;
    transform: translateY(2px);
    transition:
      opacity var(--wp-fast) var(--wp-ease),
      transform var(--wp-fast) var(--wp-ease);
  }
  .card:hover .sync-apply,
  .sync-apply:focus-visible {
    opacity: 1;
    transform: none;
  }
  .sync-applied {
    position: absolute;
    right: 8px;
    bottom: 8px;
    display: inline-flex;
    align-items: center;
    gap: 3px;
    padding: 2px 8px;
    border-radius: var(--wp-r-pill);
    background: var(--wp-card);
    color: var(--wp-d-created);
    font-size: 11.5px;
  }
  @media (hover: none) {
    .sync-apply {
      opacity: 1;
      transform: none;
    }
  }
  @keyframes sync-arrive {
    from {
      transform: translateY(-3px);
      box-shadow: 0 0 0 4px color-mix(in srgb, var(--sm) 30%, transparent);
    }
  }
  .card.sync-quiet {
    opacity: 0.45;
    filter: saturate(0.6);
    transition: opacity var(--wp-base) var(--wp-ease);
  }
  .card.sync-quiet:hover {
    opacity: 0.85;
  }
  .sync-chips {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    padding-right: 26px;
  }
  .sync-chip {
    font-size: 11px;
    line-height: 16px;
    padding: 1px 7px;
    border-radius: var(--wp-r-pill);
    border: 1px solid color-mix(in srgb, var(--sm) 40%, transparent);
    background: color-mix(in srgb, var(--sm) 15%, transparent);
    color: var(--wp-text);
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    .card.sync-in {
      animation: none;
    }
  }
</style>
