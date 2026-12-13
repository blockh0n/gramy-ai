import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  computeSidebarWidth,
  LAYOUT_BREAKPOINTS,
  resolveViewportMode,
  SIDEBAR_MAX_DESKTOP_WIDTH_PX,
  useAppLayout,
} from '@/composables/useAppLayout';

const ROOT_DIR = process.cwd();

function readProjectFile(relativePath: string): string {
  return fs.readFileSync(path.join(ROOT_DIR, relativePath), 'utf8');
}

test('resolveViewportMode classifies mobile, tablet, and desktop breakpoints accurately', () => {
  assert.equal(resolveViewportMode(320), 'mobile');
  assert.equal(resolveViewportMode(390), 'mobile');
  assert.equal(resolveViewportMode(LAYOUT_BREAKPOINTS.mobileMax), 'mobile');

  assert.equal(resolveViewportMode(LAYOUT_BREAKPOINTS.mobileMax + 1), 'tablet');
  assert.equal(resolveViewportMode(768), 'tablet');
  assert.equal(resolveViewportMode(900), 'tablet');
  assert.equal(resolveViewportMode(LAYOUT_BREAKPOINTS.tabletMax), 'tablet');

  assert.equal(resolveViewportMode(LAYOUT_BREAKPOINTS.tabletMax + 1), 'desktop');
  assert.equal(resolveViewportMode(1280), 'desktop');
  assert.equal(resolveViewportMode(1440), 'desktop');
  assert.equal(resolveViewportMode(1920), 'desktop');
});

test('computeSidebarWidth satisfies device class targets and preserves Primary visibility', () => {
  // Mobile (<= 600px): ~95vw leaving ~5% visible continuation strip
  assert.equal(computeSidebarWidth(375), Math.round(375 * 0.95));
  assert.equal(computeSidebarWidth(390), Math.round(390 * 0.95));
  assert.equal(computeSidebarWidth(600), 570);

  // Small tablet (601–768px): keeps meaningful Primary area rather than fixed 440px
  for (const width of [601, 680, 768]) {
    const sidebarWidth = computeSidebarWidth(width);
    const remainingPrimary = width - sidebarWidth;
    assert.ok(
      sidebarWidth < 440,
      `Small tablet (${width}px) sidebar (${sidebarWidth}px) should stay below 440px`,
    );
    assert.ok(
      remainingPrimary >= 280,
      `Small tablet (${width}px) must keep meaningful Primary (${remainingPrimary}px)`,
    );
  }

  // Large tablet (769–1024px): 380–440px and meaningful Primary remaining
  for (const width of [769, 900, 1024]) {
    const sidebarWidth = computeSidebarWidth(width);
    assert.ok(sidebarWidth >= 380 && sidebarWidth <= 440, `Got ${sidebarWidth} at ${width}px`);
    assert.ok(width - sidebarWidth >= 380, `Primary too narrow at ${width}px`);
  }

  // Standard desktop (1025–1439px): 360–440px
  for (const width of [1025, 1280, 1439]) {
    const sidebarWidth = computeSidebarWidth(width);
    assert.ok(sidebarWidth >= 360 && sidebarWidth <= SIDEBAR_MAX_DESKTOP_WIDTH_PX);
  }

  // Large desktop (>= 1440px): 380–440px hard-capped at 440px
  for (const width of [1440, 1680, 2560]) {
    const sidebarWidth = computeSidebarWidth(width);
    assert.ok(sidebarWidth >= 380 && sidebarWidth <= SIDEBAR_MAX_DESKTOP_WIDTH_PX);
  }
});

test('useAppLayout manages single-source state across open/close/toggle and viewport resizes', () => {
  // Desktop starts open
  const desktopLayout = useAppLayout({ initialWidth: 1440 });
  assert.equal(desktopLayout.viewportMode.value, 'desktop');
  assert.equal(desktopLayout.sidebarOpen.value, true);
  assert.equal(desktopLayout.state.value.sidebarOpen, true);
  assert.equal(desktopLayout.state.value.sidebarWidth, computeSidebarWidth(1440));

  desktopLayout.toggleSidebar();
  assert.equal(desktopLayout.sidebarOpen.value, false);
  desktopLayout.openSidebar();
  assert.equal(desktopLayout.sidebarOpen.value, true);
  desktopLayout.closeSidebar();
  assert.equal(desktopLayout.sidebarOpen.value, false);
  desktopLayout.setSidebarOpen(true);
  assert.equal(desktopLayout.sidebarOpen.value, true);

  // Resizing across breakpoints adapts mode and width without desynchronizing sidebarOpen
  desktopLayout.updateViewportWidth(820);
  assert.equal(desktopLayout.viewportMode.value, 'tablet');
  assert.equal(desktopLayout.sidebarWidth.value, computeSidebarWidth(820));
  assert.equal(desktopLayout.sidebarOpen.value, true);

  desktopLayout.updateViewportWidth(390);
  assert.equal(desktopLayout.viewportMode.value, 'mobile');
  assert.equal(desktopLayout.isMobile.value, true);
  assert.equal(desktopLayout.sidebarWidth.value, computeSidebarWidth(390));
  assert.equal(desktopLayout.sidebarOpen.value, true);

  // Tablet & mobile start closed by default
  const tabletLayout = useAppLayout({ initialWidth: 800 });
  assert.equal(tabletLayout.viewportMode.value, 'tablet');
  assert.equal(tabletLayout.sidebarOpen.value, false);

  const mobileLayout = useAppLayout({ initialWidth: 390 });
  assert.equal(mobileLayout.viewportMode.value, 'mobile');
  assert.equal(mobileLayout.sidebarOpen.value, false);
});

test('Stage 1 layout architecture enforces permanent Primary & push-based Sidebar without overlays', () => {
  const homeView = readProjectFile('src/views/HomeView.vue');
  const appLayout = readProjectFile('src/components/layout/AppLayout.vue');
  const sidebarRegion = readProjectFile('src/components/layout/SidebarRegion.vue');
  const primaryRegion = readProjectFile('src/components/layout/PrimaryRegion.vue');
  const workspace = readProjectFile('src/components/chat/ConversationWorkspace.vue');
  const playground = readProjectFile('src/components/ui/CharacterPlayground.vue');

  // HomeView uses AppLayout and keeps Primary/Character permanently mounted
  assert.match(homeView, /<AppLayout/);
  assert.match(homeView, /<template #sidebar>/);
  assert.match(homeView, /<template #primary>/);
  assert.doesNotMatch(homeView, /<GramyCharacter[^>]*v-if=/);
  assert.doesNotMatch(homeView, /isMobileDrawerOpen/);
  assert.doesNotMatch(homeView, /mobileCharacterAnchorStyle/);

  // Sidebar toggle lives inside .home-header__left with accessibility metadata
  assert.match(
    homeView,
    /<div class="home-header__left">[\s\S]*?aria-controls="app-sidebar-region"/,
  );
  assert.match(
    homeView,
    /:aria-label="[\s\S]*?layout\.sidebarOpen\.value \? t\('navigation\.closeSidebar'\) : t\('navigation\.openSidebar'\)/,
  );
  assert.match(homeView, /:aria-expanded="layout\.sidebarOpen\.value"/);

  // AppLayout owns both permanent regions with synchronized transition & reduced motion
  assert.match(appLayout, /<SidebarRegion/);
  assert.match(appLayout, /<PrimaryRegion/);
  assert.match(appLayout, /--layout-sidebar-width/);
  assert.match(appLayout, /--layout-transition-duration/);
  assert.match(appLayout, /@include reduced-motion/);

  // SidebarRegion uses flex push (margin-left) rather than overlay positioning
  assert.match(sidebarRegion, /id="app-sidebar-region"/);
  assert.match(sidebarRegion, /margin-left:\s*calc\(var\(--layout-sidebar-width\) \* -1\)/);
  assert.doesNotMatch(sidebarRegion, /position:\s*fixed/);

  // PrimaryRegion preserves character rendering dimensions on mobile (100vw + overflow clipping)
  assert.match(primaryRegion, /overflow:\s*hidden/);
  assert.match(primaryRegion, /&--mobile &__viewport\s*\{[\s\S]*?width:\s*100vw;[\s\S]*?min-width:\s*100vw;/);
  assert.doesNotMatch(primaryRegion, /v-if="[^"]*primary/);

  // ConversationWorkspace no longer owns scrim or fixed mobile drawer
  assert.doesNotMatch(workspace, /workspace-scrim/);
  assert.doesNotMatch(workspace, /workspace-sidebar--mobile/);
  assert.doesNotMatch(workspace, /position:\s*fixed/);
  assert.doesNotMatch(workspace, /v-if="isOpen"/);

  // CharacterPlayground migrated out of Primary into SidebarPlaygroundRouteView without overlay positioning
  assert.doesNotMatch(homeView, /<CharacterPlayground/);
  assert.doesNotMatch(playground, /position:\s*fixed/);
  assert.doesNotMatch(playground, /position:\s*absolute/);
});
