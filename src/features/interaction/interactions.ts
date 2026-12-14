import * as THREE from 'three';
import { gsap } from 'gsap';
import type { SceneContext } from '../../shared/three/scene';
import { CONFIG } from '../../shared/three/config';
import type {
  CoverUserData,
  MailboxUserData,
  PageGroupUserData,
  PageMeshUserData,
  PageSide,
  TabUserData,
} from '../../shared/three/types';
import { findLinkAt } from './linkRegistry';
import type { GltfPropUserData } from '../book/gltfProp';
import { createLetterWriter } from '../contact/contactForm';
import type { ContactLetter } from '../contact/contactLetter';
import { playLetterFlight } from '../contact/letterFlight';
import { requestPageImages } from '../../shared/render/textures';
import { createHud } from './hud';
import { showTextVersion } from '../content/textVersion';

type ViewMode = 'book' | 'letter';

// Delay between consecutive pages when jumping several pages at once (tabs): they fan over
// together instead of one full flip after another.
const FLIP_STAGGER = 0.12;

// Honour the OS "reduce motion" setting: GSAP animations play near-instantly and the
// looping cover teaser is skipped.
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
function applyMotionPreference() {
  gsap.globalTimeline.timeScale(reducedMotion.matches ? 20 : 1);
}
applyMotionPreference();
reducedMotion.addEventListener('change', applyMotionPreference);

// glTF props are added to the scene asynchronously, so collect them fresh
// on each pointer event rather than caching at setup time.
function collectGltfProps(scene: THREE.Scene): THREE.Object3D[] {
  return scene.children.filter((o) => (o.userData as Partial<GltfPropUserData>).isGltfProp);
}

export function setupInteractions(
  ctx: SceneContext,
  frontCover: THREE.Mesh,
  pageGroups: THREE.Group[],
  extraTargets: THREE.Object3D[] = [],
  contact?: ContactLetter,
) {
  const raycaster = new THREE.Raycaster();
  const mouse = new THREE.Vector2();
  let busy = false;
  let hoveredTab: THREE.Mesh | null = null;
  const HIGHLIGHT = 0xffff88;
  const contactLetter = contact?.mesh;
  const letterCanvas = contact?.canvas;

  // --- Camera view modes: 'book' (default) and 'letter' (writing). ---
  // Clicking the peeking letter orbits the camera around to face the angled
  // sheet; clicking the peeking book orbits back. The user writes directly on
  // the paper via a hidden input (no modal).
  let viewMode: ViewMode = 'book';
  const currentTarget = new THREE.Vector3(0, 0, 0);
  // lookAt is imperative, so re-apply the (tweened) target every frame.
  ctx.addUpdater(() => ctx.camera.lookAt(currentTarget));
  const writer = contact
    ? createLetterWriter(contact.canvas, { anchor: (field) => letterFieldScreenPos(field) })
    : null;

  // Screen position (CSS px) of a letter field, for placing the hidden input (IME window).
  function letterFieldScreenPos(field: 'subject' | 'email' | 'message') {
    if (!contactLetter || !letterCanvas) return null;
    const { u, v } = letterCanvas.fieldAnchorUV(field);
    const { width, height } = CONFIG.letter.size;
    // The plane was built in XY and rotated flat (rotateX(-PI/2)): local (x, y) -> (x, 0, -y).
    const local = new THREE.Vector3((u - 0.5) * width, 0, -(v - 0.5) * height);
    const ndc = contactLetter.localToWorld(local).project(ctx.camera);
    return {
      x: ((ndc.x + 1) / 2) * window.innerWidth,
      y: ((1 - ndc.y) / 2) * window.innerHeight,
    };
  }
  // True from a successful send until the "letter flies off" animation finishes;
  // gates letter taps so the in-flight sheet can't be re-submitted.
  let posting = false;

  // Viewport-based zoom-out so the scene stays framed on small screens.
  function viewportScale(): number {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    const aspect = w / h;
    let scale: number;
    if (w <= 360) scale = 1.9;
    else if (w <= 480) scale = 1.7;
    else if (w <= 640) scale = 1.5;
    else if (w <= 820) scale = 1.25;
    else scale = 1;
    if (aspect < 0.7) scale *= 1.1;
    return scale;
  }

  // Camera position + lookAt target for a given mode.
  // - book:   look at the origin from the default raised/tilted offset.
  // - letter: orbit around to face the angled sheet. The look-down angle is set
  //           purely by viewPitchDeg (0 = level, 90 = straight down); the zoom
  //           is the fixed viewDistance, so changing the pitch only tilts the
  //           view without moving the camera nearer/farther. The whole offset is
  //           then yawed by the letter's rotation so we end up square to it.
  function cameraPlacementForMode(mode: ViewMode) {
    const scale = viewportScale();
    if (mode === 'letter') {
      const target = CONFIG.letter.position.clone();
      const pitch = THREE.MathUtils.degToRad(CONFIG.letter.viewPitchDeg);
      // Unit direction from the letter toward the camera: raised by `pitch`,
      // horizontal part pointing along +Z (toward the default viewing side).
      const dir = new THREE.Vector3(0, Math.sin(pitch), Math.cos(pitch));
      dir.applyAxisAngle(new THREE.Vector3(0, 1, 0), CONFIG.letter.rotationY);
      const dist = CONFIG.letter.viewDistance * scale;
      return { pos: target.clone().addScaledVector(dir, dist), target };
    }
    return {
      pos: new THREE.Vector3(0, CONFIG.cameraPos.y * scale, CONFIG.cameraPos.z * scale),
      target: new THREE.Vector3(0, 0, 0),
    };
  }

  // Pan the camera (position + lookAt target) to the given mode.
  function panToMode(mode: ViewMode, onComplete?: () => void) {
    const { pos, target } = cameraPlacementForMode(mode);
    busy = true;
    gsap.to(ctx.camera.position, {
      x: pos.x,
      y: pos.y,
      z: pos.z,
      duration: CONFIG.animDuration,
      ease: CONFIG.animEase,
    });
    gsap.to(currentTarget, {
      x: target.x,
      y: target.y,
      z: target.z,
      duration: CONFIG.animDuration,
      ease: CONFIG.animEase,
      onUpdate: () => ctx.camera.lookAt(currentTarget),
      onComplete: () => {
        busy = false;
        onComplete?.();
      },
    });
  }

  // --- "Tap the book" teaser: the cover peeks open and closes on a loop ---
  // until the user interacts for the first time, hinting that the book is clickable.
  const TEASER_OPEN_ANGLE = 0.1; // radians the cover lifts at the peak of the hint
  let teaser: gsap.core.Timeline | null = null;
  let teaserStopped = false;

  function startCoverTeaser() {
    const coverUD = frontCover.userData as CoverUserData;
    if (coverUD.isOpen) return; // never run once the book is open
    if (reducedMotion.matches) return;
    const pivot = coverUD.parentPivot;
    teaser = gsap.timeline({ repeat: -1, repeatDelay: 1.1, delay: 1.0 });
    teaser
      .to(pivot.rotation, {
        z: TEASER_OPEN_ANGLE,
        duration: 0.7,
        ease: 'sine.inOut',
      })
      .to(pivot.rotation, {
        z: 0,
        duration: 0.7,
        ease: 'sine.inOut',
      });
  }

  // Stop the teaser the moment the user does anything.
  // settleClosed=true gently returns the half-open cover to closed (e.g. on hover);
  // when a click is about to open the cover, leave it so toggleCover owns the rotation.
  function stopCoverTeaser(settleClosed = false) {
    if (teaserStopped) return;
    teaserStopped = true;
    if (teaser) {
      teaser.kill();
      teaser = null;
    }
    const coverUD = frontCover.userData as CoverUserData;
    gsap.killTweensOf(coverUD.parentPivot.rotation);
    if (settleClosed && !coverUD.isOpen) {
      gsap.to(coverUD.parentPivot.rotation, { z: 0, duration: 0.25, ease: 'sine.out' });
    }

    // Fade out the "tap to open" text hint on first interaction.
    const hint = document.getElementById('click-hint');
    if (hint) {
      hint.classList.add('is-hidden');
      window.setTimeout(() => hint.remove(), 700);
    }
  }

  function onWindowResize() {
    ctx.camera.aspect = window.innerWidth / window.innerHeight;
    ctx.camera.updateProjectionMatrix();
    ctx.renderer.setSize(window.innerWidth, window.innerHeight);
    adjustCameraForViewport();
    if (viewMode === 'letter') writer?.reposition();
  }

  // Place the camera for the ACTIVE view mode (book or letter). Used on init and
  // resize, so resizing while writing a letter keeps the letter centered instead
  // of snapping back to the book.
  function adjustCameraForViewport() {
    const { pos, target } = cameraPlacementForMode(viewMode);
    ctx.camera.position.copy(pos);
    currentTarget.copy(target);
    ctx.camera.lookAt(currentTarget);
  }

  //

  function computeDesiredFlipsFromObject(obj: THREE.Object3D): number {
    const total = pageGroups.length;
    // Walk up to find the page mesh and its group
    let cur: THREE.Object3D | null = obj;
    let pageMesh: THREE.Mesh | null = null;
    let group: THREE.Group | null = null;
    while (cur) {
      const udAny = cur.userData as Partial<PageMeshUserData & PageGroupUserData>;
      if ((udAny as PageMeshUserData).isPageMesh && cur instanceof THREE.Mesh)
        pageMesh = cur as THREE.Mesh;
      if ((udAny as PageGroupUserData).pageIndex != null && cur instanceof THREE.Group) {
        group = cur as THREE.Group;
        break;
      }
      cur = cur.parent;
    }
    if (pageMesh && group) {
      const side = (pageMesh.userData as PageMeshUserData).side;
      const gIndex = (group.userData as PageGroupUserData).pageIndex;
      // Absolute desired flipped count so that:
      // - front side target is on right stack top: flips = total - 1 - gIndex
      // - back side target is on left stack:      flips = total - gIndex
      const flips = side === 'front' ? total - 1 - gIndex : total - gIndex;
      return Math.max(0, Math.min(total, flips));
    }
    // Fallback: derive from TabUserData if available
    const ud = obj.userData as Partial<TabUserData>;
    if (ud && typeof ud.contentIndex === 'number') {
      const p = ud.contentIndex;
      const s = Math.floor(p / 2);
      const flips = p % 2 === 0 ? s : s + 1;
      return Math.max(0, Math.min(total, flips));
    }
    if (ud && typeof ud.targetFlips === 'number')
      return Math.max(0, Math.min(total, ud.targetFlips));
    if (ud && typeof ud.targetPageIndex === 'number')
      return Math.max(0, Math.min(total, ud.targetPageIndex));
    return 0;
  }

  // Has a raycast from the current pointer hit the contact letter mesh?
  function pointerHitsLetter(): boolean {
    if (!contactLetter) return false;
    return raycaster.intersectObject(contactLetter, true).length > 0;
  }

  // The UV (0..1, three.js convention) where the pointer hits the letter, or null.
  function pointerLetterUV(): THREE.Vector2 | null {
    if (!contactLetter) return null;
    const hit = raycaster.intersectObject(contactLetter, true)[0];
    return hit?.uv ?? null;
  }

  // Has a raycast from the current pointer hit the book (cover or any page)?
  function pointerHitsBook(): boolean {
    return raycaster.intersectObjects([frontCover, ...pageGroups], true).length > 0;
  }

  // The mailbox/post loads asynchronously, so look it up fresh from the scene
  // each time (a captured reference would be null at setup). Returns null until
  // the model has loaded and tagged itself with userData.isMailbox.
  function findMailbox(): THREE.Object3D | null {
    return (
      ctx.scene.children.find((o) => (o.userData as Partial<MailboxUserData>).isMailbox) ?? null
    );
  }

  // Has a raycast from the current pointer hit the post?
  function pointerHitsPost(): boolean {
    const post = findMailbox();
    return !!post && raycaster.intersectObject(post, true).length > 0;
  }

  // World-space "slot" the letter flies into. Measured once at load time and
  // cached on the post's userData (see post.ts). Null if the post isn't loaded.
  function mailboxSlotWorld(): THREE.Vector3 | null {
    const post = findMailbox();
    return (post?.userData as Partial<MailboxUserData>)?.slot ?? null;
  }

  // --- Book position ---
  // -1 = cover closed; 0..total = number of pages flipped to the left (cover open).
  // Every way of moving (page/cover clicks, tabs, HUD buttons, arrow keys) goes through goTo.
  const total = pageGroups.length;
  const contentPages = Math.max(1, total * 2);
  let position = -1;

  // Content page numbers (1-based) visible at a position, for the HUD.
  function pageLabel(pos: number): string {
    if (pos < 0) return '表紙';
    const left = pos * 2; // back side of the last flipped sheet
    const right = pos * 2 + 1; // front side of the next sheet
    const shown = [left, right].filter((p) => p >= 1 && p <= contentPages);
    return `${shown.join('–')} / ${contentPages}`;
  }

  const hud = createHud({
    prev: () => {
      stopCoverTeaser(true);
      goTo(position - 1);
    },
    next: () => {
      stopCoverTeaser(true);
      goTo(position + 1);
    },
    back: () => leaveLetter(),
    send: () => submitAndFly(),
    text: () => {
      stopCoverTeaser(true);
      showTextVersion({ closable: true });
    },
  });

  function updateHud() {
    hud.setPage({ label: pageLabel(position), canPrev: position > -1, canNext: position < total });
  }

  // Load images for the sheets around a position (the visible spread plus one on each side).
  function requestImagesNear(pos: number) {
    const flips = Math.max(0, pos);
    // With `flips` pages turned, the visible sheets are groups total-1-flips (right) and
    // total-flips (left). Load those and one sheet further each way.
    for (let g = total - flips - 2; g <= total - flips + 1; g++) {
      if (g < 0 || g >= total) continue;
      requestPageImages(g, 'front');
      requestPageImages(g, 'back');
    }
  }

  // Move to a position, flipping the cover and pages as needed. Jumps of several pages
  // stagger the flips so they fan over together.
  function goTo(targetPos: number) {
    const target = Math.max(-1, Math.min(total, targetPos));
    if (busy || target === position || viewMode !== 'book') return;
    busy = true;
    const from = position;
    const dur = CONFIG.animDuration;
    const gap = Math.abs(target - from) > 1 ? FLIP_STAGGER : dur;
    requestImagesNear(target);

    const steps: Array<() => void> = [];
    if (target > from) {
      if (from < 0) steps.push(() => toggleCover(frontCover));
      // Flip the next sheets off the right stack, top first: group total-1-k for the k-th flip.
      for (let k = Math.max(0, from); k < target; k++) {
        const g = pageGroups[total - 1 - k];
        steps.push(() => togglePage(g));
      }
    } else {
      // Flip back from the left stack, top first, then close the cover if requested.
      for (let k = from - 1; k >= Math.max(0, target); k--) {
        const g = pageGroups[total - 1 - k];
        steps.push(() => togglePage(g));
      }
      if (target < 0) steps.push(() => toggleCover(frontCover));
    }

    steps.forEach((step, i) => gsap.delayedCall(i * gap, step));
    const end = (steps.length - 1) * gap + dur + 0.05;
    gsap.delayedCall(end, () => {
      position = target;
      busy = false;
      updateHud();
    });
  }

  // --- Letter mode ---

  function enterLetter(field: 'subject' | 'email' | 'message') {
    viewMode = 'letter';
    hud.setMode('letter');
    // Focus the hidden input NOW (synchronously in the tap) so mobile keyboards open —
    // iOS ignores focus() fired later from the pan callback.
    writer?.begin(field);
    panToMode('letter', () => writer?.reposition());
  }

  function leaveLetter() {
    if (viewMode !== 'letter' || posting || busy) return;
    writer?.end();
    viewMode = 'book';
    hud.setMode('book');
    panToMode('book'); // camera-only; book keeps its page state
  }

  // Submit the letter and, on success, fly it into the post and return to book.
  function submitAndFly(): void {
    if (posting) return; // guard against double-taps
    writer?.submit(() => {
      posting = true;
      const slot = mailboxSlotWorld();
      // Pan back to the book shortly after the letter starts its flight.
      window.setTimeout(() => {
        viewMode = 'book';
        hud.setMode('book');
        panToMode('book');
      }, 700);
      if (contactLetter) {
        playLetterFlight(contactLetter, slot, () => {
          writer?.reset();
          posting = false;
        });
      } else {
        writer?.reset();
        posting = false;
      }
    });
  }

  function setPointer(clientX: number, clientY: number) {
    mouse.x = (clientX / window.innerWidth) * 2 - 1;
    mouse.y = -(clientY / window.innerHeight) * 2 + 1;
    raycaster.setFromCamera(mouse, ctx.camera);
  }

  function onSceneClick(event: MouseEvent) {
    // First user action ends the "tap the book" teaser animation
    // and settles the half-open cover back to closed.
    stopCoverTeaser(true);
    if (busy) return;
    setPointer(event.clientX, event.clientY);

    // --- Letter mode: tap the post to send, tap a field to switch the caret,
    // tap the book to leave. Hard-gate so book flips / tabs never fire here. ---
    if (viewMode === 'letter') {
      // While the sent letter is flying into the post, ignore all taps so it
      // can't be re-submitted or re-focused mid-animation.
      if (posting) return;

      // Tap the post → submit + fly the letter into it.
      if (pointerHitsPost()) {
        submitAndFly();
        return;
      }

      // Tap a field region → move the caret there.
      const uv = pointerLetterUV();
      if (uv && letterCanvas) {
        const hit = letterCanvas.hitTest(uv.x, uv.y);
        if (hit) {
          writer?.focusField(hit);
          return;
        }
      }
      if (pointerHitsBook()) leaveLetter();
      return;
    }

    // --- Book mode: clicking the peeking letter orbits over to face it. ---
    if (pointerHitsLetter()) {
      const uv = pointerLetterUV();
      const hit = uv && letterCanvas ? letterCanvas.hitTest(uv.x, uv.y) : null;
      // Opening the letter focuses a writable field; null falls back to subject.
      enterLetter(hit ?? 'subject');
      return;
    }

    // Include any clickable glTF props sitting directly under the scene.
    const targets: THREE.Object3D[] = [
      frontCover,
      ...pageGroups,
      ...extraTargets,
      ...collectGltfProps(ctx.scene),
    ];
    const intersects = raycaster.intersectObjects(targets, true);
    if (intersects.length === 0) return;

    // Prioritize tabs regardless of occluding pages
    for (const hit of intersects) {
      if ((hit.object.userData as Partial<TabUserData>).isTab) {
        goTo(computeDesiredFlipsFromObject(hit.object));
        return;
      }
    }

    // glTF prop: walk up from the hit mesh to the prop root and play it.
    for (const hit of intersects) {
      let cur: THREE.Object3D | null = hit.object;
      while (cur) {
        const pud = cur.userData as Partial<GltfPropUserData>;
        if (pud.isGltfProp && typeof pud.play === 'function') {
          pud.play();
          return;
        }
        cur = cur.parent;
      }
    }

    const validTargets = getInteractiveObjects(frontCover, pageGroups);
    // Consider only the first visible hit whose root is in current interactive set
    let firstVisible: THREE.Intersection | null = null;
    for (const h of intersects) {
      const root = getRootObject(h.object as THREE.Mesh);
      if (validTargets.includes(root)) {
        firstVisible = h;
        break;
      }
    }
    if (!firstVisible) return;

    // A link on the page takes priority over turning it.
    const obj = firstVisible.object;
    const ud = obj.userData as Partial<CoverUserData & PageMeshUserData>;
    if (ud.isPageMesh && firstVisible.uv && obj.parent) {
      const pageIndex = (obj.parent.userData as PageGroupUserData).pageIndex;
      const side = ud.side as PageSide;
      const uvx = side === 'back' ? 1 - firstVisible.uv.x : firstVisible.uv.x;
      const uvy = side === 'back' ? 1 - firstVisible.uv.y : firstVisible.uv.y;
      const url = findLinkAt(pageIndex, side, uvx, uvy);
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
    }

    // Cover: closed -> open it; open (lying on the left) -> close it.
    if (ud.isCover) {
      goTo((frontCover.userData as CoverUserData).isOpen ? -1 : 0);
      return;
    }
    // Page: the right stack turns forward, the left stack turns back.
    if (ud.isPageMesh && obj.parent) {
      const flipped = (obj.parent.userData as PageGroupUserData).isFlipped;
      goTo(flipped ? position - 1 : position + 1);
    }
  }

  // Hover: pointer cursor over clickable things + tab highlight. Raycasting is throttled to
  // one pass per animation frame, and only runs for a real mouse (touch has no hover).
  let hoverFrame = 0;
  const lastPointer = { x: 0, y: 0 };

  function updateHover() {
    hoverFrame = 0;
    setPointer(lastPointer.x, lastPointer.y);

    // Show a pointer cursor only over things a click actually responds to.
    // The clickable set depends on the view mode.
    let clickableTargets: THREE.Object3D[];
    if (viewMode === 'letter') {
      // While writing: the letter (to move between fields), the post (to send) and the book
      // (to go back) are clickable.
      const post = findMailbox();
      clickableTargets = [
        ...(contactLetter ? [contactLetter] : []),
        frontCover,
        ...pageGroups,
        ...(post ? [post] : []),
      ];
    } else {
      // Book mode: top page(s)/cover, tabs, props, and the peeking letter.
      clickableTargets = [
        ...getInteractiveObjects(frontCover, pageGroups),
        ...extraTargets,
        ...collectGltfProps(ctx.scene),
        ...(contactLetter ? [contactLetter] : []),
      ];
    }
    const hits = raycaster.intersectObjects(clickableTargets, true);
    ctx.renderer.domElement.style.cursor = hits.length > 0 ? 'pointer' : 'default';

    // Tab hover highlight (book mode only), reusing the same raycast.
    let newHover: THREE.Mesh | null = null;
    if (viewMode === 'book') {
      const tabHit = hits.find((h) => (h.object.userData as Partial<TabUserData>).isTab);
      if (tabHit) {
        const o = tabHit.object;
        // The optional invisible hitbox is a child of the visible tab.
        newHover =
          o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial
            ? o
            : o.parent instanceof THREE.Mesh
              ? o.parent
              : null;
      }
    }
    if (hoveredTab !== newHover) {
      if (hoveredTab) {
        const udPrev = hoveredTab.userData as TabUserData;
        const mPrev = hoveredTab.material as THREE.MeshStandardMaterial;
        if (udPrev.baseColor != null) mPrev.color.setHex(udPrev.baseColor);
      }
      hoveredTab = newHover;
      if (hoveredTab) {
        const ud = hoveredTab.userData as TabUserData;
        const m = hoveredTab.material as THREE.MeshStandardMaterial;
        if (ud.baseColor == null) ud.baseColor = m.color.getHex();
        m.color.setHex(HIGHLIGHT);
      }
    }
  }

  const canvasEl = ctx.renderer.domElement;
  // `click` (not pointerdown) so a scroll/drag or an accidental touch doesn't trigger
  // anything, and on-screen buttons never leak clicks into the scene underneath.
  const onClick = (e: MouseEvent) => onSceneClick(e);
  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    lastPointer.x = e.clientX;
    lastPointer.y = e.clientY;
    if (!hoverFrame) hoverFrame = requestAnimationFrame(updateHover);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // The text version is open on top: leave the 3D scene alone.
    if (document.documentElement.classList.contains('show-text')) return;
    if (e.key === 'Escape' && viewMode === 'letter') {
      e.preventDefault();
      leaveLetter();
      return;
    }
    // Arrow keys turn pages, unless the user is typing in a field.
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.isContentEditable)) return;
    if (viewMode !== 'book') return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault();
      stopCoverTeaser(true);
      goTo(position + (e.key === 'ArrowRight' ? 1 : -1));
    }
  };

  canvasEl.setAttribute('role', 'img');
  canvasEl.setAttribute(
    'aria-label',
    '机の上の本。クリックするか、左右の矢印キーやボタンでページをめくれます。',
  );

  window.addEventListener('resize', onWindowResize);
  window.addEventListener('keydown', onKeyDown);
  canvasEl.addEventListener('click', onClick);
  canvasEl.addEventListener('pointermove', onPointerMove, { passive: true });

  // Initial camera fit, HUD state, and the first spread's images.
  adjustCameraForViewport();
  hud.setMode('book');
  updateHud();
  requestImagesNear(0);

  // Begin the "tap the book" teaser once everything is set up.
  startCoverTeaser();

  return {
    dispose: () => {
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('keydown', onKeyDown);
      canvasEl.removeEventListener('click', onClick);
      canvasEl.removeEventListener('pointermove', onPointerMove);
      if (hoverFrame) cancelAnimationFrame(hoverFrame);
      if (teaser) teaser.kill();
      writer?.dispose();
      hud.dispose();
    },
  };
}

export function makeSetPageTexture(pageGroups: THREE.Group[]) {
  return function setPageTexture(
    pageIndex: number,
    texture: THREE.Texture,
    side: PageSide = 'front',
  ) {
    const group = pageGroups.find((g) => (g.userData as PageGroupUserData).pageIndex === pageIndex);
    if (!group) return;
    const mesh = group.children.find((c) => (c.userData as PageMeshUserData).side === side) as
      THREE.Mesh | undefined;
    if (!mesh) return;
    if (side === 'back') {
      texture = texture.clone();
      texture.center.set(0.5, 0.5);
      texture.rotation = Math.PI;
    }
    const mat = mesh.material as THREE.MeshStandardMaterial;
    mat.map = texture;
    mat.needsUpdate = true;
  };
}

function getRootObject(mesh: THREE.Mesh): THREE.Object3D {
  const ud = mesh.userData as Partial<CoverUserData & PageMeshUserData>;
  if (ud.isCover) return mesh;
  if (ud.isPageMesh && mesh.parent) return mesh.parent;
  return mesh;
}

function getInteractiveObjects(
  frontCover: THREE.Mesh,
  pageGroups: THREE.Group[],
): THREE.Object3D[] {
  const interactive: THREE.Object3D[] = [];
  const isOpen = (frontCover.userData as CoverUserData).isOpen;

  if (!isOpen) {
    interactive.push(frontCover);
  } else {
    // Right stack top: highest index not flipped
    let topRight: THREE.Group | null = null;
    for (let i = pageGroups.length - 1; i >= 0; i--) {
      if (!(pageGroups[i].userData as PageGroupUserData).isFlipped) {
        topRight = pageGroups[i];
        break;
      }
    }
    if (topRight) interactive.push(topRight);

    // Left stack top: lowest index that is flipped
    let topLeft: THREE.Group | null = null;
    for (let i = 0; i < pageGroups.length; i++) {
      if ((pageGroups[i].userData as PageGroupUserData).isFlipped) {
        topLeft = pageGroups[i];
        break;
      }
    }
    if (topLeft) interactive.push(topLeft);
    else interactive.push(frontCover);
  }

  return interactive;
}

function toggleCover(mesh: THREE.Mesh) {
  const ud = mesh.userData as CoverUserData;
  const pivot = ud.parentPivot;
  const isOpen = ud.isOpen;

  // Cancel any leftover teaser tween so it doesn't fight this open/close animation.
  gsap.killTweensOf(pivot.rotation);

  const targetRot = isOpen ? 0 : Math.PI;
  const rightY =
    CONFIG.coverThickness + CONFIG.pageCount * CONFIG.pageThickness + CONFIG.coverThickness / 2;
  const leftY = CONFIG.coverThickness / 2;
  const targetY = isOpen ? rightY : leftY;

  gsap.to(pivot.rotation, { z: targetRot, duration: CONFIG.animDuration, ease: CONFIG.animEase });
  gsap.to(pivot.position, {
    y: targetY,
    duration: CONFIG.animDuration,
    ease: CONFIG.animEase,
    onComplete: () => {
      ud.isOpen = !isOpen;
    },
  });
}

function togglePage(group: THREE.Group) {
  const ud = group.userData as PageGroupUserData;
  const isFlipped = ud.isFlipped;
  const index = ud.pageIndex;

  const openRot = Math.PI;
  const targetRot = isFlipped ? 0 : openRot;
  const EPS = 0.001;
  const rightY = CONFIG.coverThickness + index * CONFIG.pageThickness + EPS;
  const leftY = CONFIG.coverThickness + (CONFIG.pageCount - 1 - index) * CONFIG.pageThickness + EPS;
  const targetY = isFlipped ? rightY : leftY;

  gsap.to(group.rotation, { z: targetRot, duration: CONFIG.animDuration, ease: CONFIG.animEase });
  gsap.to(group.position, {
    y: targetY,
    duration: CONFIG.animDuration,
    ease: CONFIG.animEase,
    onComplete: () => {
      ud.isFlipped = !isFlipped;
    },
  });
}

//
//
