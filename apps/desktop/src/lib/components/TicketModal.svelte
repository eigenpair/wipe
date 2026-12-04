<script lang="ts">
  import { fade, scale, fly } from 'svelte/transition';
  import { browser } from '$app/environment';
  import { get } from 'svelte/store';
  import {
    X,
    Pencil,
    Send,
    Flag,
    Check,
    CheckSquare,
    ShieldCheck,
    ChevronLeft,
    ChevronRight,
    Paperclip
  } from 'lucide-svelte';
  import Chip from './ui/Chip.svelte';
  import Avatar from './Avatar.svelte';
  import Markdown from './Markdown.svelte';
  import LabelPicker from './LabelPicker.svelte';
  import AssigneePicker from './AssigneePicker.svelte';
  import Attachments from './Attachments.svelte';
  import ChecksSection from './ChecksSection.svelte';
  import StagedMedia from './StagedMedia.svelte';
  import WatchToggle from './WatchToggle.svelte';
  import MdToolbar from './MdToolbar.svelte';
  import { mdkeys, mdlists } from '$lib/md';
  import { mention } from '$lib/mention';
  import { lightbox, openLightbox } from '$lib/stores/lightbox';
  import { api, mediaUrl } from '$lib/api';
  import {
    board,
    definitions,
    identities,
    currentProject,
    readOnly as rewinding,
    markSelfChange,
    applyTicket,
    attachFile,
    attachPath,
    makeCover
  } from '$lib/stores/board';
  import {
    formatDate,
    mediaKind,
    priorityColor,
    activityPhrase,
    looksLikePath,
    filesFromClipboard,
    autosize
  } from '$lib/utils';
  import type { Activity, Attachment, Comment, Ticket, TicketPatch } from '$lib/types';

  type FeedItem =
    | { type: 'comment'; ts: string; comment: Comment }
    | { type: 'event'; ts: string; event: Activity };

  let { ticketId = null, onclose }: { ticketId: string | null; onclose: () => void } = $props();

  const reduced = browser && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dur = reduced ? 0 : 200;

  let ticket = $derived<Ticket | undefined>(
    $board?.lists.flatMap((l) => l.tickets).find((t) => t.id === ticketId)
  );
  let currentList = $derived($board?.lists.find((l) => l.tickets.some((t) => t.id === ticketId)));
  let readOnly = $derived($rewinding);

  // The ticket's images, in attachment order. The first is the cover: the one
  // its card shows on the board, and the one the header opens on. With more than
  // one, the header is a small gallery - the buttons on the image, or the left
  // and right arrow keys, step through them (and wrap around).
  let images = $derived<Attachment[]>(
    ticket?.attachments.filter((a) => mediaKind(a.mime, a.name) === 'image') ?? []
  );
  // Remembered by path, so the image in view stays put when attachments change.
  let shownPath = $state<string | null>(null);
  $effect(() => {
    void ticketId;
    shownPath = null;
  });
  let shownAt = $derived(Math.max(0, images.findIndex((a) => a.path === shownPath)));
  let shown = $derived<Attachment | undefined>(images[shownAt]);
  // The image in view becomes the cover; it stays in view (now as number one).
  let makingCover = $state(false);
  async function makeShownCover() {
    if (!ticket || !shown || shownAt === 0 || makingCover) return;
    makingCover = true;
    shownPath = shown.path;
    try {
      await makeCover(ticket.id, shown.path);
    } finally {
      makingCover = false;
    }
  }
  function stepImage(by: -1 | 1) {
    if (images.length < 2) return;
    shownPath = images[(shownAt + by + images.length) % images.length].path;
  }

  // Comments and activity events, interleaved and sorted newest-first - the
  // Trello-style timeline in the right pane.
  let feed = $derived<FeedItem[]>(
    ticket
      ? [
          ...ticket.comments.map(
            (c): FeedItem => ({ type: 'comment', ts: c.created, comment: c })
          ),
          ...ticket.activity.map((a): FeedItem => ({ type: 'event', ts: a.ts, event: a }))
        ].sort((x, y) => new Date(y.ts).getTime() - new Date(x.ts).getTime())
      : []
  );

  let saveError = $state<string | null>(null);

  function proj() {
    return get(currentProject) ?? undefined;
  }

  async function patch(p: TicketPatch) {
    if (!ticket) return;
    saveError = null;
    // Your own edits from this modal shouldn't flash on the board as "activity" -
    // suppress the highlight and reflect the server's result immediately.
    markSelfChange(ticket.id);
    try {
      applyTicket(await api.patchTicket(ticket.id, p, proj()));
    } catch (e) {
      saveError = e instanceof Error ? e.message : String(e);
    }
  }

  // --- title ---
  // Shown formatted (inline Markdown, references as chips); a click edits it.
  let titleDraft = $state('');
  let titleFocused = $state(false);
  let titleEditing = $state(false);
  $effect(() => {
    if (!titleFocused && ticket) titleDraft = ticket.title;
  });

  function startTitle(e?: MouseEvent) {
    // A reference chip in the title navigates instead (RefPreview handles it).
    if ((e?.target as Element | null)?.closest?.('.wref')) return;
    if (ticket) titleDraft = ticket.title;
    titleFocused = true;
    titleEditing = true;
  }

  async function saveTitle() {
    titleFocused = false;
    titleEditing = false;
    // The title is single-line semantically; collapse any pasted newlines.
    const v = titleDraft.replace(/\s*\n\s*/g, ' ').trim();
    if (ticket && v && v !== ticket.title) await patch({ title: v });
  }

  // --- body (description) ---
  //
  // Editing is per-ticket and deliberate: the editor belongs to exactly one
  // ticket (`editingFor`), a save only ever targets that ticket, and leaving
  // without saving (click outside, Escape, refresh) stashes the text as a local
  // draft - shown with a "draft" pill and prefilled on the next Edit, but never
  // written to the ticket and never producing activity.
  let editingBody = $state(false);
  let bodyDraft = $state('');
  let hasDraft = $state(false);
  let editingFor: string | null = null;

  function draftKey(id: string) {
    return `wipe:draft:${get(currentProject) ?? ''}:${id}`;
  }
  function readDraft(id: string): string | null {
    try {
      return localStorage.getItem(draftKey(id));
    } catch {
      return null;
    }
  }
  function writeDraft(id: string, text: string | null) {
    try {
      if (text === null) localStorage.removeItem(draftKey(id));
      else localStorage.setItem(draftKey(id), text);
    } catch {
      /* drafts are best-effort */
    }
  }

  // Per-ticket reset: the popup ALWAYS opens in preview mode and no edit state
  // survives switching tickets (previously the open editor could save one
  // ticket's text into another).
  let openedFor = $state<string | null>(null);
  $effect(() => {
    if (ticketId === openedFor) return;
    openedFor = ticketId;
    editingBody = false;
    editingFor = null;
    bodyDraft = '';
    saveError = null;
    commentDraft = '';
    titleFocused = false;
    titleEditing = false;
    hasDraft = ticketId ? readDraft(ticketId) !== null : false;
  });

  // While the editor is open, continuously stash the draft so a refresh or an
  // accidental close never loses text. A draft identical to the saved body is
  // not a draft - drop it so no stale "draft" pill lingers.
  $effect(() => {
    if (!editingBody || !editingFor) return;
    writeDraft(editingFor, bodyDraft === (ticket?.body ?? '') ? null : bodyDraft);
  });

  function startBody() {
    if (!ticket) return;
    bodyDraft = readDraft(ticket.id) ?? ticket.body ?? '';
    editingFor = ticket.id;
    editingBody = true;
  }
  /** Deliberate save: writes the ticket (records activity) and clears the draft. */
  async function saveBody() {
    const target = editingFor;
    editingBody = false;
    editingFor = null;
    // Hardening: never let a leftover editor write into a different ticket.
    if (!ticket || !target || target !== ticket.id) return;
    writeDraft(target, null);
    hasDraft = false;
    if (bodyDraft !== (ticket.body ?? '')) await patch({ body: bodyDraft });
  }
  /** Explicit discard: drops the edits and the cached draft. */
  function cancelBody() {
    if (editingFor) writeDraft(editingFor, null);
    hasDraft = false;
    editingBody = false;
    editingFor = null;
  }
  /** Leave edit mode keeping the draft cached (click outside / Escape / close). */
  function stashBody() {
    editingBody = false;
    if (editingFor) hasDraft = readDraft(editingFor) !== null;
    editingFor = null;
  }

  // --- comments ---
  let commentDraft = $state('');
  // Media pasted into the comment box belongs to that comment (the screenshot
  // it talks about): it is staged in the board's media store right away, shown
  // under the box, and sent with the comment - like a forum post's media.
  let commentMedia = $state<Attachment[]>([]);
  let commentUploading = $state(0);
  async function stageForComment(files: File[]) {
    saveError = null;
    for (const f of files) {
      commentUploading++;
      try {
        const a = await api.stageMedia(f, proj());
        if (!commentMedia.some((m) => m.path === a.path)) commentMedia = [...commentMedia, a];
      } catch (e) {
        saveError = e instanceof Error ? e.message : String(e);
      } finally {
        commentUploading--;
      }
    }
  }
  function onPasteComment(e: ClipboardEvent) {
    if (!ticket || readOnly) return;
    const files = filesFromClipboard(e.clipboardData);
    if (files.length) {
      e.preventDefault();
      void stageForComment(files);
      return;
    }
    // (a pasted local path still attaches that file to the ticket)
    void onPasteAttach(e, 'comment');
  }
  $effect(() => {
    void ticketId;
    commentMedia = [];
  });

  async function addComment() {
    const b = commentDraft.trim();
    const media = commentMedia;
    // (an image alone is a comment too; wait for a paste still uploading)
    if (!ticket || (!b && !media.length) || commentUploading) return;
    commentDraft = '';
    commentMedia = [];
    saveError = null;
    markSelfChange(ticket.id);
    try {
      await api.addComment(ticket.id, b, undefined, proj(), media);
    } catch (e) {
      saveError = e instanceof Error ? e.message : String(e);
      // Not sent: the text and its media come back into the box.
      commentDraft = b;
      commentMedia = media;
    }
  }

  async function deleteComment(commentId: string) {
    if (!ticket) return;
    saveError = null;
    markSelfChange(ticket.id);
    try {
      applyTicket(await api.deleteComment(ticket.id, commentId, proj()));
    } catch (e) {
      saveError = e instanceof Error ? e.message : String(e);
    }
  }

  function identityFor(id: string) {
    return $identities.find((i) => i.id === id);
  }
  // Activity actors and CLI comment authors are stored as the full git identity
  // (`Name <email>`), while identities are keyed by email - so resolve either form.
  function identityForActor(actor: string) {
    const direct = identityFor(actor);
    if (direct) return direct;
    const m = actor.match(/<([^>]+)>/);
    return m ? identityFor(m[1]) : undefined;
  }
  function displayActor(actor: string) {
    const found = identityForActor(actor);
    if (found) return found.display_name;
    const m = actor.match(/^(.*?)\s*<[^>]+>$/);
    return m && m[1] ? m[1] : actor;
  }
  function resolveName(id: string) {
    return identityFor(id)?.display_name ?? displayActor(id);
  }
  // Pasting media or a filesystem path into the title/description attaches it to
  // the ticket instead of inserting text: clipboard files/images upload directly;
  // a pasted local path is read by the daemon. Dedupe (incl. accidental double
  // Ctrl+V) is handled server-side by content hash, so the same file never
  // attaches twice.
  //
  // What was just pasted is previewed right where it was pasted (under that
  // field), so it can be inspected in place without scrolling to Attachments.
  let pasted = $state<{ at: 'title' | 'body' | 'comment'; files: File[]; paths: string[] }>({
    at: 'body',
    files: [],
    paths: []
  });
  async function onPasteAttach(e: ClipboardEvent, at: 'title' | 'body' | 'comment' = 'body') {
    if (!ticket || readOnly) return;
    const files = filesFromClipboard(e.clipboardData);
    if (files.length) {
      e.preventDefault();
      pasted = { at, files: [...(pasted.at === at ? pasted.files : []), ...files], paths: pasted.at === at ? pasted.paths : [] };
      for (const f of files) await attachFile(ticket.id, f);
      return;
    }
    const text = e.clipboardData?.getData('text') ?? '';
    if (looksLikePath(text)) {
      e.preventDefault();
      const p = text.trim();
      pasted = { at, files: pasted.at === at ? pasted.files : [], paths: [...(pasted.at === at ? pasted.paths : []), p] };
      await attachPath(ticket.id, p);
    }
  }
  $effect(() => {
    // A different ticket never shows the previous one's pastes.
    void ticketId;
    pasted = { at: 'body', files: [], paths: [] };
  });

  function close() {
    // Closing with the editor open stashes the draft (it is NOT saved).
    if (editingBody) stashBody();
    onclose();
  }

  let bodyArea = $state<HTMLTextAreaElement | null>(null);
  let commentArea = $state<HTMLTextAreaElement | null>(null);
  /** Focus a field once it is rendered. */
  function focusOnMount(node: HTMLTextAreaElement) {
    requestAnimationFrame(() => {
      node.focus();
      node.setSelectionRange(node.value.length, node.value.length);
    });
  }
  function onKey(e: KeyboardEvent) {
    if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && ticketId && images.length > 1) {
      // The arrows belong to whatever is being typed in, to an open full-screen
      // preview, and to shortcuts with a modifier - only otherwise to the gallery.
      if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      if (get(lightbox)) return;
      const el = e.target instanceof HTMLElement ? e.target : null;
      if (el?.isContentEditable || el?.closest('input, textarea, select')) return;
      e.preventDefault();
      stepImage(e.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    if (e.key !== 'Escape' || !ticketId) return;
    // An inner control (open popover, a checklist-item edit input) that handled the
    // Escape marks it defaultPrevented - don't also close the whole modal then.
    if (e.defaultPrevented) return;
    // First Escape leaves the editor (draft kept); the next closes the popup.
    if (editingBody) stashBody();
    else close();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if ticketId && ticket}
  <div class="scrim" transition:fade={{ duration: dur }} onclick={close} role="presentation"></div>
  <div class="modal-wrap" role="dialog" aria-modal="true" aria-label="Ticket details">
    <div
      class="modal wp-scroll"
      transition:scale={{ duration: dur, start: 0.97, opacity: 0 }}
    >
      <!-- cover -->
      {#if shown}
        <div class="cover">
          <img src={mediaUrl(shown.path, proj())} alt={shown.name} />
          {#if images.length > 1}
            <button class="cover-nav prev" aria-label="Previous image" onclick={() => stepImage(-1)}
              ><ChevronLeft size={20} /></button
            >
            <button class="cover-nav next" aria-label="Next image" onclick={() => stepImage(1)}
              ><ChevronRight size={20} /></button
            >
            <div class="cover-bar">
              <span class="cover-tag" aria-live="polite">{shownAt + 1} / {images.length}</span>
              {#if shownAt === 0}
                <span class="cover-tag" title="The image this ticket's card shows on the board"
                  >Cover</span
                >
              {:else if !readOnly}
                <button
                  class="cover-tag make"
                  title="Show this image on the ticket's card on the board"
                  disabled={makingCover}
                  onclick={makeShownCover}>Make cover</button
                >
              {/if}
            </div>
          {/if}
        </div>
      {/if}

      <button class="close" aria-label="Close" onclick={close}><X size={18} /></button>

      <div class="pad">
        <div class="idrow">
          {#if currentList}<span class="listtag">{currentList.name}</span>{/if}
          <span class="tid">{ticket.id}</span>
          {#if ticket.legacy_id}<span class="tid" title="Id before the switch to hex ids"
              >(was {ticket.legacy_id})</span
            >{/if}
          {#if !readOnly}<WatchToggle kind="tickets" id={ticket.id} />{/if}
          {#if readOnly}<span class="ro">read-only</span>{/if}
        </div>

        <!-- title: formatted; click to edit (auto-grows and wraps; Enter commits) -->
        {#if readOnly}
          <h2 class="title-ro"><Markdown source={ticket.title} inline /></h2>
        {:else if !titleEditing}
          <div
            class="title-view"
            role="button"
            tabindex="0"
            title="Edit the title (Ctrl+B / I / U format it, @ references)"
            onclick={startTitle}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                startTitle();
              }
            }}
          >
            <Markdown source={ticket.title} inline />
          </div>
        {:else}
          <textarea
            class="title-input"
            rows="1"
            bind:value={titleDraft}
            use:autosize={titleDraft}
            use:focusOnMount
            use:mention
            use:mdkeys
            onpaste={(e) => onPasteAttach(e, 'title')}
            onfocus={() => (titleFocused = true)}
            onblur={saveTitle}
            onkeydown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                if (ticket) titleDraft = ticket.title;
                e.currentTarget.blur();
              }
            }}
          ></textarea>
          {#if pasted.at === 'title' && (pasted.files.length || pasted.paths.length)}
            <div class="pasted"><span class="pasted-cap">Attached</span>
              <StagedMedia files={pasted.files} paths={pasted.paths} />
            </div>
          {/if}
        {/if}

        <!-- labels + members -->
        <div class="two-col">
          <div class="field">
            <span class="flabel">Labels</span>
            {#if readOnly}
              <div class="chips-ro">
                {#each ticket.labels as l (l)}<Chip>{l}</Chip>{:else}<span class="dim">-</span>{/each}
              </div>
            {:else}
              <LabelPicker selected={ticket.labels} onchange={(labels) => patch({ labels })} />
            {/if}
          </div>

          <div class="field">
            <span class="flabel">Members</span>
            {#if readOnly}
              <div class="chips-ro">
                {#each ticket.assignees as a (a)}
                  <span class="pill-ro">
                    <Avatar id={a} identity={identityFor(a)} size={20} />{identityFor(a)
                      ?.display_name ?? a}
                  </span>
                {:else}
                  <span class="dim">-</span>
                {/each}
              </div>
            {:else}
              <AssigneePicker
                selected={ticket.assignees}
                onchange={(assignees) => patch({ assignees })}
              />
            {/if}
          </div>
        </div>

        <!-- priority -->
        <div class="field">
          <span class="flabel">Priority</span>
          <div class="prio-row">
            {#if ticket.priority}
              <span class="prio-dot" style="--d:{priorityColor(ticket.priority)}"></span>
            {:else}
              <Flag size={13} class="flag" />
            {/if}
            {#if readOnly}
              <span class="prio-val">{ticket.priority ?? '-'}</span>
            {:else}
              <select
                class="sel"
                value={ticket.priority ?? ''}
                onchange={(e) =>
                  patch({ priority: e.currentTarget.value === '' ? null : e.currentTarget.value })}
              >
                <option value="">- none -</option>
                {#each $definitions.priorities as p (p)}
                  <option value={p}>{p}</option>
                {/each}
              </select>
            {/if}
          </div>
        </div>

        <!-- description -->
        <div class="field">
          <div class="flabel-row">
            <span class="flabel">Description</span>
            {#if !readOnly}
              <div class="edit-actions">
                {#if editingBody}
                  <button class="linkbtn" onclick={cancelBody}>Cancel</button>
                  <button class="savebtn" onclick={saveBody}><Check size={12} /> Save</button>
                {:else}
                  {#if hasDraft}
                    <span class="draft-pill" title="You have an unsaved draft - Edit resumes it"
                      >draft</span
                    >
                  {/if}
                  <button class="linkbtn" onclick={startBody}><Pencil size={12} /> Edit</button>
                {/if}
              </div>
            {/if}
          </div>
          {#if editingBody && !readOnly}
            <div class="editor">
              <MdToolbar target={bodyArea} />
              <textarea
                class="body-edit wp-scroll"
                bind:this={bodyArea}
                bind:value={bodyDraft}
                use:autosize={bodyDraft}
                use:focusOnMount
                use:mention
                use:mdkeys
                use:mdlists
                onpaste={(e) => onPasteAttach(e, 'body')}
                placeholder="Markdown supported - @ to reference a ticket, post or person…"
              ></textarea>
            </div>
          {:else if ticket.body}
            <!-- svelte-ignore a11y_click_events_have_key_events -->
            <div
              class="body-view"
              role="button"
              tabindex="0"
              onclick={(e) => {
                const t = e.target as Element;
                // Links and reference chips keep working inside the description.
                if (t.closest('a, .wref, input, img')) return;
                if (!readOnly) startBody();
              }}
            >
              <Markdown source={ticket.body} />
            </div>
          {:else if !readOnly}
            <button class="body-empty" onclick={startBody}>
              {hasDraft ? 'Resume your description draft…' : 'Add a more detailed description…'}
            </button>
          {:else}
            <span class="dim">No description.</span>
          {/if}
          {#if pasted.at === 'body' && (pasted.files.length || pasted.paths.length)}
            <div class="pasted"><span class="pasted-cap">Attached</span>
              <StagedMedia files={pasted.files} paths={pasted.paths} />
            </div>
          {/if}
        </div>

        <!-- checklist (worker to-dos) -->
        <ChecksSection
          kind="checklist"
          label="Checklist"
          icon={CheckSquare}
          ticketId={ticket.id}
          items={ticket.checklist}
          {readOnly}
          placeholder="Add an item…"
          onerror={(m) => (saveError = m)}
        />

        <!-- acceptance criteria (what a reviewer ticks to accept the work) -->
        <ChecksSection
          kind="acceptance"
          label="Acceptance criteria"
          icon={ShieldCheck}
          ticketId={ticket.id}
          items={ticket.acceptance}
          {readOnly}
          placeholder="Add a criterion…"
          onerror={(m) => (saveError = m)}
        />

        <!-- attachments -->
        <div class="field">
          <span class="flabel">Attachments</span>
          <Attachments ticketId={ticket.id} attachments={ticket.attachments} {readOnly} />
        </div>

        {#if saveError}<div class="err">{saveError}</div>{/if}

        <footer class="d-foot">
          <span class="ts"
            >Created {formatDate(ticket.created)} · Updated {formatDate(ticket.updated)}</span
          >
        </footer>
      </div>
    </div>

    <!-- activity: comments + events, newest first - a section of its own beside
         the ticket, scrolling on its own -->
    <aside
      class="side wp-noscrollbar"
      transition:fly={{ x: 18, duration: dur, opacity: 0 }}
      aria-label="Activity"
    >
         <div class="side-head">Activity</div>
         {#if !readOnly}
           <div class="c-add">
             <textarea
               class="c-input"
               rows="2"
               placeholder="Write a comment… (@ to reference, Ctrl+Enter sends)"
               bind:this={commentArea}
               bind:value={commentDraft}
               use:autosize={commentDraft}
               use:mention
               use:mdkeys
               use:mdlists
               onpaste={onPasteComment}
               onkeydown={(e) => {
                 if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) addComment();
               }}
             ></textarea>
             <div class="c-tools">
               <MdToolbar target={commentArea} />
               <button class="c-send" aria-label="Send comment" title="Send (Ctrl+Enter)" onclick={addComment}>
                 <Send size={14} />
               </button>
             </div>
             {#if commentMedia.length || commentUploading}
               <div class="pasted">
                 <span class="pasted-cap"
                   >{commentUploading ? 'Uploading…' : 'Attached to this comment'}</span
                 >
                 <div class="c-media">
                   {#each commentMedia as m (m.path)}
                     <span class="c-staged">
                       {#if mediaKind(m.mime, m.name) === 'image'}
                         <button
                           class="c-thumb"
                           onclick={() =>
                             openLightbox({ src: mediaUrl(m.path, proj()), name: m.name, kind: 'image' })}
                         >
                           <img src={mediaUrl(m.path, proj())} alt={m.name} />
                         </button>
                       {:else}
                         <span class="c-file"><Paperclip size={12} />{m.name}</span>
                       {/if}
                       <button
                         class="c-unstage"
                         aria-label="Remove {m.name} from the comment"
                         title="Remove from the comment"
                         onclick={() => (commentMedia = commentMedia.filter((x) => x.path !== m.path))}
                         ><X size={12} /></button
                       >
                     </span>
                   {/each}
                 </div>
               </div>
             {/if}
             {#if pasted.at === 'comment' && (pasted.files.length || pasted.paths.length)}
               <div class="pasted"><span class="pasted-cap">Attached to the ticket</span>
                 <StagedMedia files={pasted.files} paths={pasted.paths} />
               </div>
             {/if}
           </div>
         {/if}
         <div class="feed">
           {#each feed as item (item.type + item.ts + (item.type === 'comment' ? item.comment.id : item.event.kind + item.event.detail))}
             {#if item.type === 'comment'}
               <div class="comment">
                 <div class="c-head">
                   <Avatar
                     id={identityForActor(item.comment.author)?.id ?? item.comment.author}
                     identity={identityForActor(item.comment.author)}
                     size={22}
                   />
                   <span class="c-author">{displayActor(item.comment.author)}</span>
                   <span class="c-time"
                     >{formatDate(item.comment.created)}{item.comment.edited
                       ? ' · edited'
                       : ''}</span
                   >
                   {#if !readOnly}
                     <button
                       class="c-del"
                       aria-label="Delete comment"
                       title="Delete comment"
                       onclick={() => deleteComment(item.comment.id)}><X size={13} /></button
                     >
                   {/if}
                 </div>
                 {#if item.comment.body}
                   <div class="c-body"><Markdown source={item.comment.body} /></div>
                 {/if}
                 {#if item.comment.attachments?.length}
                   <div class="c-media">
                     {#each item.comment.attachments as m (m.path)}
                       {#if mediaKind(m.mime, m.name) === 'image'}
                         <button
                           class="c-thumb"
                           onclick={() =>
                             openLightbox({ src: mediaUrl(m.path, proj()), name: m.name, kind: 'image' })}
                         >
                           <img src={mediaUrl(m.path, proj())} alt={m.name} loading="lazy" />
                         </button>
                       {:else}
                         <button
                           class="c-file"
                           onclick={() =>
                             openLightbox({
                               src: mediaUrl(m.path, proj()),
                               name: m.name,
                               kind: mediaKind(m.mime, m.name)
                             })}
                         >
                           <Paperclip size={12} />{m.name}
                         </button>
                       {/if}
                     {/each}
                   </div>
                 {/if}
               </div>
             {:else}
               <div class="event">
                 <Avatar
                   id={identityForActor(item.event.actor)?.id ?? item.event.actor}
                   identity={identityForActor(item.event.actor)}
                   size={22}
                 />
                 <div class="e-text">
                   <span class="e-actor">{displayActor(item.event.actor)}</span>
                   {activityPhrase(item.event.kind, item.event.detail, resolveName)}
                   <span class="e-time">{formatDate(item.event.ts)}</span>
                 </div>
               </div>
             {/if}
           {/each}
           {#if feed.length === 0}
             <span class="dim">No activity yet.</span>
           {/if}
         </div>
    </aside>
  </div>
{/if}

<style>
  .scrim {
    position: fixed;
    inset: 0;
    background: rgba(8, 8, 8, 0.62);
    backdrop-filter: blur(7px) saturate(0.9);
    -webkit-backdrop-filter: blur(7px) saturate(0.9);
    z-index: 80;
  }
  /* The ticket and its activity side by side, each scrolling on its own: a long
     discussion never stretches the ticket, and the ticket gets the width. */
  .modal-wrap {
    position: fixed;
    inset: 0;
    z-index: 81;
    display: flex;
    align-items: flex-start;
    justify-content: center;
    gap: 20px;
    padding: 5vh 24px;
    pointer-events: none;
  }
  .modal {
    position: relative;
    pointer-events: auto;
    flex: 0 1 700px;
    min-width: 0;
    max-height: 90vh;
    overflow-y: auto;
    background: var(--wp-card);
    border: 1px solid var(--wp-border);
    border-radius: var(--wp-r-lg);
    box-shadow: var(--wp-shadow-lift);
  }
  .cover {
    position: relative;
    width: 100%;
    max-height: 260px;
    overflow: hidden;
    border-radius: var(--wp-r-lg) var(--wp-r-lg) 0 0;
    background: var(--wp-surface);
  }
  .cover img {
    display: block;
    width: 100%;
    max-height: 260px;
    object-fit: cover;
  }
  .cover-nav {
    position: absolute;
    top: 50%;
    transform: translateY(-50%);
    display: inline-flex;
    padding: 8px;
    border-radius: var(--wp-r-pill);
    border: none;
    background: color-mix(in srgb, var(--wp-card) 70%, transparent);
    backdrop-filter: blur(4px);
    color: var(--wp-text-muted);
    cursor: pointer;
  }
  .cover-nav.prev {
    left: 12px;
  }
  .cover-nav.next {
    right: 12px;
  }
  .cover-nav:hover {
    background: var(--wp-elevated);
    color: var(--wp-text);
  }
  .cover-bar {
    position: absolute;
    left: 12px;
    bottom: 12px;
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .cover-tag {
    padding: 3px 9px;
    border-radius: var(--wp-r-pill);
    background: color-mix(in srgb, var(--wp-card) 78%, transparent);
    backdrop-filter: blur(4px);
    color: var(--wp-text);
    font-size: 11px;
    font-family: var(--wp-font-mono);
    line-height: 16px;
  }
  .cover-tag.make {
    border: 1px solid color-mix(in srgb, var(--wp-accent) 55%, transparent);
    cursor: pointer;
  }
  .cover-tag.make:hover:not(:disabled) {
    background: var(--wp-elevated);
    border-color: var(--wp-accent);
  }
  .cover-tag.make:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .close {
    position: absolute;
    top: 12px;
    right: 12px;
    z-index: 2;
    display: inline-flex;
    padding: 6px;
    border-radius: var(--wp-r-sm);
    border: none;
    background: color-mix(in srgb, var(--wp-card) 70%, transparent);
    backdrop-filter: blur(4px);
    color: var(--wp-text-muted);
    cursor: pointer;
  }
  .close:hover {
    background: var(--wp-elevated);
    color: var(--wp-text);
  }
  .pad {
    padding: 22px 26px 22px;
    display: flex;
    flex-direction: column;
    gap: 18px;
    min-width: 0;
  }
  /* Activity: no panel of its own - comments float as cards on the backdrop. */
  .side {
    pointer-events: auto;
    flex: 0 1 470px;
    min-width: 0;
    max-height: 90vh;
    overflow-y: auto;
    overscroll-behavior: contain;
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 2px 2px 24px;
    /* Fade the edges instead of drawing a scrollbar. */
    mask-image: linear-gradient(to bottom, #000 calc(100% - 28px), transparent);
  }
  .side .side-head {
    color: rgba(255, 255, 255, 0.78);
    padding: 4px 2px 0;
  }
  @media (max-width: 1080px) {
    .modal-wrap {
      flex-direction: column;
      align-items: center;
      overflow-y: auto;
      pointer-events: auto;
    }
    .modal,
    .side {
      flex: none;
      width: min(700px, 100%);
      max-height: none;
      overflow: visible;
      mask-image: none;
    }
  }
  .pasted {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  /* A comment's own media: thumbnails under its text (and under the box while
     it is being written); a click opens the full-screen preview. */
  .c-media {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 6px;
  }
  .c-thumb {
    padding: 0;
    border: 1px solid var(--wp-border);
    border-radius: var(--wp-r-sm);
    background: none;
    cursor: zoom-in;
    overflow: hidden;
  }
  .c-thumb img {
    display: block;
    height: 120px;
    max-width: 240px;
    object-fit: cover;
  }
  .c-file {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 26px;
    padding: 0 9px;
    border: 1px solid var(--wp-border);
    border-radius: var(--wp-r-sm);
    background: var(--wp-card);
    color: var(--wp-text-muted);
    font-size: 12px;
  }
  button.c-file {
    cursor: pointer;
  }
  .c-staged {
    position: relative;
    display: inline-flex;
  }
  .c-unstage {
    position: absolute;
    top: 4px;
    right: 4px;
    display: inline-flex;
    padding: 3px;
    border: none;
    border-radius: var(--wp-r-pill);
    background: color-mix(in srgb, var(--wp-card) 78%, transparent);
    backdrop-filter: blur(4px);
    color: var(--wp-text);
    cursor: pointer;
  }
  .pasted-cap {
    font-size: 11px;
    color: var(--wp-text-subtle);
  }
  /* Phones: full-width sheet, safe-area aware. */
  @media (max-width: 700px) {
    .modal-wrap {
      padding: 0 0 24px;
      gap: 12px;
    }
    .modal {
      width: 100%;
      border-radius: 0;
      border: none;
    }
    .side {
      padding: 0 10px 24px;
    }
    .cover,
    .cover img {
      border-radius: 0;
      max-height: 180px;
    }
    .pad {
      padding: 16px 16px max(22px, env(safe-area-inset-bottom));
    }
    .close {
      top: max(10px, env(safe-area-inset-top));
    }
  }
  .side-head {
    font-family: var(--wp-font-display);
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--wp-text-muted);
  }
  .feed {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .event {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    padding: 6px 10px;
    border-radius: var(--wp-r-md);
    background: color-mix(in srgb, var(--wp-card) 82%, transparent);
  }
  .e-text {
    font-size: 12.5px;
    line-height: 1.45;
    color: var(--wp-text-muted);
    padding-top: 2px;
  }
  .e-actor {
    font-weight: 600;
    color: var(--wp-text);
  }
  .e-time {
    display: block;
    margin-top: 1px;
    font-family: var(--wp-font-mono);
    font-size: 10.5px;
    color: var(--wp-text-subtle);
  }
  .idrow {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .listtag {
    font-family: var(--wp-font-display);
    font-size: 10px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 2px 8px;
    border-radius: var(--wp-r-pill);
    background: color-mix(in srgb, var(--wp-accent) 14%, transparent);
    color: var(--wp-accent);
  }
  .tid {
    font-family: var(--wp-font-mono);
    font-size: 12px;
    color: var(--wp-text-subtle);
  }
  .ro {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    padding: 2px 6px;
    border-radius: var(--wp-r-sm);
    border: 1px solid var(--wp-border-strong);
    color: var(--wp-text-muted);
  }
  .title-input {
    font-family: var(--wp-font-display);
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.3;
    width: 100%;
    padding: 6px 8px;
    margin: -6px -8px;
    border: 1px solid transparent;
    border-radius: var(--wp-r-sm);
    background: transparent;
    color: var(--wp-text);
    /* A wrapping auto-grow field (not a single-line input): long titles break
       onto new lines instead of scrolling out of view. */
    resize: none;
    overflow: hidden;
    display: block;
  }
  .title-input:hover {
    border-color: var(--wp-border);
  }
  .title-input:focus {
    background: var(--wp-canvas);
    border-color: var(--wp-border-strong);
  }
  .title-ro,
  .title-view {
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .title-view {
    font-family: var(--wp-font-display);
    padding: 6px 8px;
    margin: -6px -8px;
    border: 1px solid transparent;
    border-radius: var(--wp-r-sm);
    cursor: text;
  }
  .title-view:hover {
    border-color: var(--wp-border);
  }
  .edit-actions {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }
  .savebtn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: 24px;
    padding: 0 10px;
    border-radius: var(--wp-r-sm);
    border: none;
    background: var(--wp-accent);
    color: var(--wp-on-accent);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
  }
  .savebtn:hover {
    background: var(--wp-accent-hover);
  }
  .draft-pill {
    font-family: var(--wp-font-mono);
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    padding: 1px 6px;
    border-radius: var(--wp-r-pill);
    background: color-mix(in srgb, var(--wp-accent) 14%, transparent);
    color: var(--wp-accent);
  }
  .two-col {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 16px;
  }
  @media (max-width: 560px) {
    .two-col {
      grid-template-columns: 1fr;
    }
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .flabel {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    width: fit-content;
    font-family: var(--wp-font-display);
    font-size: 11px;
    font-weight: 600;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--wp-text-muted);
  }
  .flabel-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .prio-row {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .prio-dot {
    width: 9px;
    height: 9px;
    border-radius: 50%;
    background: var(--d);
    flex: none;
  }
  :global(.prio-row .flag) {
    color: var(--wp-text-subtle);
  }
  .prio-val {
    text-transform: capitalize;
    font-size: 14px;
  }
  .sel {
    height: 32px;
    padding: 0 8px;
    border-radius: var(--wp-r-sm);
    border: 1px solid var(--wp-border);
    background: var(--wp-card);
    color: var(--wp-text);
    cursor: pointer;
    text-transform: capitalize;
  }
  .linkbtn {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    background: none;
    border: none;
    color: var(--wp-text-muted);
    font-size: 12px;
    cursor: pointer;
  }
  .linkbtn:hover {
    color: var(--wp-accent);
  }
  .editor {
    display: flex;
    flex-direction: column;
    border-radius: var(--wp-r-md);
    border: 1px solid var(--wp-border);
    background: var(--wp-canvas);
    overflow: hidden;
  }
  .editor :global(.mdbar) {
    border-bottom: 1px solid var(--wp-border);
    background: var(--wp-surface);
  }
  .body-edit {
    min-height: 150px;
    resize: vertical;
    padding: 12px;
    border: none;
    outline: none;
    background: var(--wp-canvas);
    color: var(--wp-text);
    font-family: var(--wp-font-mono);
    font-size: 13px;
    line-height: 1.5;
  }
  .body-view {
    display: block;
    text-align: left;
    background: none;
    border: 1px solid transparent;
    border-radius: var(--wp-r-md);
    padding: 8px 10px;
    margin: -8px -10px;
    cursor: text;
    color: inherit;
  }
  .body-view:hover {
    background: var(--wp-surface);
  }
  .body-empty {
    text-align: left;
    padding: 12px;
    border-radius: var(--wp-r-md);
    border: 1px solid var(--wp-border);
    background: var(--wp-surface);
    color: var(--wp-text-subtle);
    font-size: 13px;
    cursor: text;
  }
  .body-empty:hover {
    background: var(--wp-elevated);
    color: var(--wp-text-muted);
  }
  .dim {
    color: var(--wp-text-subtle);
    font-size: 13px;
  }
  .chips-ro {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .pill-ro {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: 12px;
    padding: 2px 8px 2px 3px;
    border-radius: var(--wp-r-pill);
    background: var(--wp-surface);
    border: 1px solid var(--wp-border);
  }
  .comment {
    border: 1px solid var(--wp-border);
    border-radius: var(--wp-r-md);
    padding: 10px 12px;
    background: var(--wp-card);
    box-shadow: var(--wp-shadow);
  }
  /* Wide content (tables, code) scrolls inside its comment, never squeezes. */
  .c-body :global(table) {
    display: block;
    overflow-x: auto;
    max-width: 100%;
  }
  .c-body :global(pre) {
    max-width: 100%;
  }
  .c-head {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-bottom: 4px;
  }
  .c-author {
    font-size: 12px;
    font-weight: 500;
  }
  .c-time {
    margin-left: auto;
    font-family: var(--wp-font-mono);
    font-size: 11px;
    color: var(--wp-text-subtle);
  }
  .c-del {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 22px;
    height: 22px;
    border: none;
    border-radius: var(--wp-r-sm);
    background: none;
    color: var(--wp-text-subtle);
    cursor: pointer;
    opacity: 0;
    transition: all var(--wp-fast) var(--wp-ease);
  }
  .comment:hover .c-del {
    opacity: 1;
  }
  .c-del:hover {
    background: var(--wp-elevated);
    color: var(--wp-error);
  }
  .c-add {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px;
    border-radius: var(--wp-r-md);
    border: 1px solid var(--wp-border);
    background: var(--wp-card);
    box-shadow: var(--wp-shadow);
  }
  .c-input {
    resize: none;
    min-height: 44px;
    padding: 4px 4px;
    border: none;
    outline: none;
    background: transparent;
    color: var(--wp-text);
    font-size: 13px;
    line-height: 1.5;
  }
  .c-tools {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
  }
  .c-send {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    height: 30px;
    width: 30px;
    flex: none;
    border-radius: var(--wp-r-sm);
    border: none;
    background: var(--wp-accent);
    color: var(--wp-on-accent);
    cursor: pointer;
  }
  .c-send:hover {
    background: var(--wp-accent-hover);
  }
  .err {
    font-size: 12px;
    color: var(--wp-error);
  }
  .d-foot {
    border-top: 1px solid var(--wp-border);
    padding-top: 12px;
  }
  .ts {
    font-family: var(--wp-font-mono);
    font-size: 11px;
    color: var(--wp-text-subtle);
  }
</style>
