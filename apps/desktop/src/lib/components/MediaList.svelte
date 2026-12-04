<script lang="ts">
  // A row of media - a forum post's, a comment's, or the media staged for a
  // comment being written: images as thumbnails, other files as chips. A click
  // opens the full-screen preview. With `onremove`, each item gets a remove
  // button (for media that is staged but not sent yet).
  import { X, Paperclip } from 'lucide-svelte';
  import { get } from 'svelte/store';
  import { mediaUrl } from '$lib/api';
  import { currentProject } from '$lib/stores/board';
  import { openLightbox } from '$lib/stores/lightbox';
  import { mediaKind } from '$lib/utils';
  import type { Attachment } from '$lib/types';

  let { media, onremove }: { media: Attachment[]; onremove?: (m: Attachment) => void } = $props();

  function url(m: Attachment) {
    return mediaUrl(m.path, get(currentProject) ?? undefined);
  }
</script>

<div class="media">
  {#each media as m (m.path)}
    {@const kind = mediaKind(m.mime, m.name)}
    <span class="item">
      {#if kind === 'image'}
        <button class="thumb" onclick={() => openLightbox({ src: url(m), name: m.name, kind })}>
          <img src={url(m)} alt={m.name} loading="lazy" />
        </button>
      {:else}
        <button class="file" onclick={() => openLightbox({ src: url(m), name: m.name, kind })}>
          <Paperclip size={12} />{m.name}
        </button>
      {/if}
      {#if onremove}
        <button class="remove" aria-label="Remove {m.name}" title="Remove" onclick={() => onremove(m)}
          ><X size={12} /></button
        >
      {/if}
    </span>
  {/each}
</div>

<style>
  .media {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .item {
    position: relative;
    display: inline-flex;
  }
  .thumb {
    padding: 0;
    border: 1px solid var(--wp-border);
    border-radius: var(--wp-r-sm);
    background: none;
    cursor: zoom-in;
    overflow: hidden;
  }
  .thumb img {
    display: block;
    height: 120px;
    max-width: 240px;
    object-fit: cover;
  }
  .file {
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
    cursor: pointer;
  }
  .remove {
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
</style>
