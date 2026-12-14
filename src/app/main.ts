import * as THREE from 'three';
import { CONFIG } from '../shared/three/config';
import { bookPages } from '../features/content/pages';
import { setBookContent } from '../features/content/state';
import { createScene } from '../shared/three/scene';
import { createBook, createDesk } from '../features/book/book';
import { setPageTextureAnisotropy } from '../shared/render/textures';
import { makeSetPageTexture, setupInteractions } from '../features/interaction/interactions';
import { createTabs } from '../features/book/tabs';
import { createDeskProps } from '../features/book/props';
import { addM5StackChan } from '../features/book/m5stackchan';
import { addPost } from '../features/book/post';
import { createContactLetter } from '../features/contact/contactLetter';
import { showTextVersion } from '../features/content/textVersion';

function hasWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    return !!(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
  } catch {
    return false;
  }
}

function init() {
  const app = document.getElementById('app');
  if (!app) return;

  if (!hasWebGL()) {
    app.hidden = true;
    showTextVersion({
      notice: 'お使いの環境では 3D 表示に対応していないため、テキスト版を表示しています。',
    });
    return;
  }

  setBookContent(bookPages);
  CONFIG.pageCount = Math.max(1, Math.ceil(bookPages.length / 2));

  const ctx = createScene(app);
  setPageTextureAnisotropy(ctx.renderer.capabilities.getMaxAnisotropy());

  createDesk(ctx.scene);
  createDeskProps(ctx.scene);
  const { pageGroups, frontCoverMesh } = createBook(ctx.scene);
  const tabs = createTabs(pageGroups);
  const contact = createContactLetter(ctx.scene);

  // Load Blender props asynchronously so they never block first paint.
  // Guard against any sync failure so it can't tear down the render loop.
  try {
    addM5StackChan(ctx);
    addPost(ctx);
  } catch (err) {
    console.error('[main] failed to add Blender props', err);
  }

  setupInteractions(ctx, frontCoverMesh, pageGroups, tabs, contact);

  const clock = new THREE.Clock();
  const loop = () => {
    const delta = clock.getDelta();
    ctx.runUpdaters(delta);
    ctx.renderer.render(ctx.scene, ctx.camera);
  };
  ctx.renderer.setAnimationLoop(loop);
  // Stop rendering while the tab is hidden to save battery.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      ctx.renderer.setAnimationLoop(null);
    } else {
      clock.getDelta(); // drop the hidden interval so mixers don't jump
      ctx.renderer.setAnimationLoop(loop);
    }
  });

  window.setPageTexture = makeSetPageTexture(pageGroups);
}

init();
