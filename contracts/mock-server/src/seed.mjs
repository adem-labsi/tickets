// Seed data that needs more than plain objects: ad files, displays, history,
// and the demo client profiles.
import { deflateSync, crc32 } from 'node:zlib';
import { createHash } from 'node:crypto';
import { zip } from './zip.mjs';

/** Solid-color PNG with a lighter band, so a display can visibly switch between ads. */
export function makePng(width, height, [r, g, b]) {
  const row = Buffer.alloc(1 + width * 3);
  const band = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) {
    row.set([r, g, b], 1 + x * 3);
    band.set([Math.min(255, r + 60), Math.min(255, g + 60), Math.min(255, b + 60)], 1 + x * 3);
  }
  const raw = Buffer.concat(Array.from({ length: height }, (_, y) => (Math.abs(y - height / 2) < height / 12 ? band : row)));
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr.set([8, 2, 0, 0, 0], 8); // 8-bit RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function addAd(branch, { id, title, mimeType, buffer, durationSec = null, width = null, height = null }) {
  const ad = {
    id,
    branchId: branch.id,
    title,
    kind: mimeType.startsWith('video/') ? 'video' : 'image',
    mimeType,
    sizeBytes: buffer.length,
    sha256: createHash('sha256').update(buffer).digest('hex'),
    durationSec,
    width,
    height,
    url: `/api/v1/ads/${id}/file`,
    createdAt: new Date().toISOString(),
  };
  branch.ads.set(id, ad);
  branch.adFiles.set(id, buffer);
  return ad;
}

/** Deterministic PRNG so stats look the same on every start */
function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Display keys used by the dev tools (displays are not authenticated; the key only identifies them). */
export const DEV_DISPLAYS = {
  hall: { branchId: 'br_central', key: 'dev-display-hall' },
  floor1: { branchId: 'br_central', key: 'dev-display-floor1' },
  east: { branchId: 'br_east', key: 'dev-display-east' },
};

const SERVICES = [
  ['svc_cash', 'A', 'Retrait d’espèces', 'Cash withdrawal', 'سحب الأموال', '#1E88E5'],
  ['svc_account', 'B', 'Ouverture de compte', 'Account opening', 'فتح حساب', '#43A047'],
  ['svc_loans', 'C', 'Crédit', 'Loans', 'القروض', '#FB8C00'],
  ['svc_transfer', 'D', 'Envoi d’argent', 'Money transfer', 'تحويل الأموال', '#8E24AA'],
];

export function seed(store, { historyDays = 14 } = {}) {
  // ---------------------------------------------------------------- bank-wide
  SERVICES.forEach(([id, code, fr, en, ar, color], i) => store.services.set(id, { id, code, name: { fr, en, ar }, active: true, sortOrder: i, color, icon: null }));
  const pc = (id, fr, en, ar, weight) => store.priorityCategories.set(id, { id, name: { fr, en, ar }, weight, active: true });
  pc('prio_senior', 'Personnes âgées', 'Seniors', 'كبار السن', 2);
  pc('prio_disabled', 'Personnes à mobilité réduite', 'Reduced mobility', 'ذوو الاحتياجات الخاصة', 3);
  pc('prio_pregnant', 'Femmes enceintes', 'Pregnant women', 'النساء الحوامل', 2);

  const central = store.addBranch({ id: 'br_central', code: 'AG-001', name: { fr: 'Agence Centrale', en: 'Central Branch', ar: 'الوكالة المركزية' } });
  const east = store.addBranch({ id: 'br_east', code: 'AG-002', name: { fr: 'Agence Est', en: 'East Branch', ar: 'وكالة الشرق' } });

  const user = (id, username, displayName, role, branchIds, counterId = null) =>
    store.users.set(id, { id, username, displayName, role, active: true, branchIds, counterId, lastLoginAt: null });
  user('usr_super', 'super', 'Super Admin', 'superadmin', []);
  user('usr_admin', 'admin', 'Admin Banque', 'bank_admin', []);
  user('usr_manager', 'manager', 'Chef d’agence Centrale', 'branch_manager', ['br_central']);
  user('usr_manager2', 'manager2', 'Chef d’agence Est', 'branch_manager', ['br_east']);
  user('usr_viewer', 'viewer', 'Lecture seule', 'viewer', ['br_central']);
  ['Amina B.', 'Karim M.', 'Sofia L.', 'Yacine D.', 'Nadia H.'].forEach((n, i) => user(`usr_agent${i + 1}`, `agent${i + 1}`, n, 'agent', ['br_central'], `ctr_c${i + 1}`));
  ['Rania K.', 'Walid S.'].forEach((n, i) => user(`usr_agent${i + 6}`, `agent${i + 6}`, n, 'agent', ['br_east'], `ctr_e${i + 1}`));

  // The mock runs at any hour: don't refuse tickets outside opening hours.
  store.settingValues.set(store.settingKey('global', null, 'hours.enforce'), { value: false, updatedAt: Date.now(), updatedBy: null });

  // ---------------------------------------------------------------- per branch
  const ctr = (b, id, n, serviceIds, status, agent) =>
    b.counters.set(id, {
      id, branchId: b.id, number: n, name: { fr: `Guichet ${n}`, en: `Counter ${n}`, ar: `الشباك ${n}` },
      serviceIds, status, currentTicketId: null, agentUserId: status === 'closed' ? null : agent, active: true,
    });
  ctr(central, 'ctr_c1', 1, ['svc_cash'], 'open', 'usr_agent1');
  ctr(central, 'ctr_c2', 2, ['svc_cash'], 'open', 'usr_agent2');
  ctr(central, 'ctr_c3', 3, ['svc_cash', 'svc_transfer'], 'open', 'usr_agent3');
  ctr(central, 'ctr_c4', 4, ['svc_account', 'svc_loans'], 'open', 'usr_agent4');
  ctr(central, 'ctr_c5', 5, ['svc_loans', 'svc_transfer'], 'closed', 'usr_agent5');
  ctr(east, 'ctr_e1', 1, ['svc_cash', 'svc_transfer'], 'open', 'usr_agent6');
  ctr(east, 'ctr_e2', 2, ['svc_account', 'svc_loans'], 'open', 'usr_agent7');

  for (const [b, prefix] of [[central, 'c'], [east, 'e']]) {
    addAd(b, { id: `ad_${prefix}_blue`, title: 'Placeholder bleu', mimeType: 'image/png', buffer: makePng(1280, 720, [11, 61, 145]), width: 1280, height: 720 });
    addAd(b, { id: `ad_${prefix}_gold`, title: 'Placeholder or', mimeType: 'image/png', buffer: makePng(1280, 720, [180, 120, 0]), width: 1280, height: 720 });
    b.playlists.set(`pl_${prefix}_default`, {
      id: `pl_${prefix}_default`, branchId: b.id, name: 'Par défaut',
      items: [
        { adId: `ad_${prefix}_blue`, durationSec: 10, weight: 2, schedule: null },
        { adId: `ad_${prefix}_gold`, durationSec: 10, weight: 1, schedule: { startDate: null, endDate: null, daysOfWeek: [], startTime: '08:00', endTime: '12:00' } },
      ],
      updatedAt: new Date().toISOString(),
    });
  }
  const display = (b, id, key, name, location, playlistId) =>
    b.displays.set(id, { id, branchId: b.id, key, name, location, status: 'offline', lastSeenAt: null, playlistId, layoutOverrides: {}, appVersion: null, isNew: false });
  display(central, 'dsp_hall', DEV_DISPLAYS.hall.key, 'Écran hall', 'Hall principal', 'pl_c_default');
  display(central, 'dsp_floor1', DEV_DISPLAYS.floor1.key, 'Écran étage 1', 'Étage 1 — crédits', 'pl_c_default');
  display(east, 'dsp_east', DEV_DISPLAYS.east.key, 'Écran hall Est', 'Hall', 'pl_e_default');
  central.displays.get('dsp_floor1').layoutOverrides = { 'display.layout': 'callsOnly' };

  // ---------------------------------------------------------------- history
  seedHistory(central, { historyDays, seed: 42, volume: 28, mix: [['svc_cash', 0.55, ['ctr_c1', 'ctr_c2', 'ctr_c3'], 180], ['svc_account', 0.12, ['ctr_c4'], 900], ['svc_loans', 0.13, ['ctr_c4', 'ctr_c5'], 1200], ['svc_transfer', 0.2, ['ctr_c3', 'ctr_c5'], 420]] });
  seedHistory(east, { historyDays, seed: 7, volume: 12, mix: [['svc_cash', 0.6, ['ctr_e1'], 200], ['svc_account', 0.1, ['ctr_e2'], 900], ['svc_loans', 0.1, ['ctr_e2'], 1200], ['svc_transfer', 0.2, ['ctr_e1'], 420]] });
}

function seedHistory(branch, { historyDays, seed, volume, mix }) {
  const rnd = mulberry32(seed);
  const store = branch.store;
  const hourWeight = { 8: 0.6, 9: 1.0, 10: 1.4, 11: 1.3, 12: 0.8, 13: 0.9, 14: 1.2, 15: 0.9 };
  const pick = (arr) => arr[Math.floor(rnd() * arr.length)];
  const agentOf = (ctrId) => branch.counters.get(ctrId)?.agentUserId ?? [...store.users.values()].find((u) => u.counterId === ctrId)?.id ?? null;
  let order = 0;
  for (let d = historyDays; d >= 1; d--) {
    const day = new Date();
    day.setHours(0, 0, 0, 0);
    day.setDate(day.getDate() - d);
    if (day.getDay() === 5 || day.getDay() === 6) continue; // Fri/Sat weekend
    const seqs = new Map();
    const dayFactor = 0.8 + rnd() * 0.5;
    for (const [hour, w] of Object.entries(hourWeight)) {
      const count = Math.round(volume * w * dayFactor);
      for (let i = 0; i < count; i++) {
        let r = rnd();
        const [serviceId, , counters, baseService] = mix.find(([, p]) => (r -= p) < 0) ?? mix[0];
        const seq = (seqs.get(serviceId) ?? 0) + 1;
        seqs.set(serviceId, seq);
        const issuedAt = day.getTime() + Number(hour) * 3_600_000 + rnd() * 3_600_000;
        const waitSec = 60 + rnd() * rnd() * 1800 * w;
        const serviceSec = baseService * (0.4 + rnd() * 1.2);
        const counterId = pick(counters);
        const outcome = rnd();
        const status = outcome < 0.08 ? 'missed' : outcome < 0.11 ? 'cancelled' : 'done';
        const calledAt = status === 'cancelled' ? null : issuedAt + waitSec * 1000;
        const servingAt = status === 'done' ? calledAt + 20_000 : null;
        branch.history.push({
          id: `tk_h_${branch.id}_${d}_${serviceId}_${seq}`,
          branchId: branch.id,
          number: `${store.services.get(serviceId).code}${String(seq).padStart(3, '0')}`,
          serviceId, seq,
          priorityCategoryId: rnd() < 0.07 ? 'prio_senior' : null,
          status, issuedAt, calledAt, servingAt,
          finishedAt: status === 'done' ? servingAt + serviceSec * 1000 : status === 'missed' ? calledAt + 90_000 : issuedAt + waitSec * 500,
          counterId: calledAt ? counterId : null,
          agentUserId: calledAt ? agentOf(counterId) : null,
          recallCount: status === 'missed' ? 2 : 0,
          missCount: status === 'missed' ? 1 : 0,
          graceUntil: null,
          transferredFromServiceId: serviceId === 'svc_loans' && rnd() < 0.1 ? 'svc_transfer' : null,
          order: ++order,
          timer: null,
        });
      }
    }
  }
  branch.history.sort((a, b) => a.issuedAt - b.issuedAt);
}

// ---------------------------------------------------------------- demo client profiles
// Two made-up banks, to show that switching client is data only:
//   curl -X POST localhost:8080/api/v1/_mock/profile/bankA
const svgLogo = (initials, fg, bg) =>
  Buffer.from(`<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80" viewBox="0 0 240 80"><rect width="240" height="80" rx="12" fill="${bg}"/><text x="120" y="54" font-family="sans-serif" font-size="40" font-weight="700" text-anchor="middle" fill="${fg}">${initials}</text></svg>`);
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));

export const DEMO_PROFILES = {
  bankA: {
    name: { fr: 'Banque Démo A', en: 'Demo Bank A', ar: 'البنك التجريبي أ' },
    initials: 'BDA',
    theme: { primary: '#0B3D91', accent: '#F2A900', background: '#061E48', surface: '#0E2F66', text: '#FFFFFF', textOnPrimary: '#FFFFFF', textOnAccent: '#1A1A1A' },
    kiosk: { template: 'grid', languages: ['ar', 'fr'], welcome: { fr: 'Bienvenue à la Banque Démo A', en: 'Welcome to Demo Bank A', ar: 'مرحبا بكم في البنك التجريبي أ' } },
    nowServing: null,
  },
  bankB: {
    name: { fr: 'Banque Démo B', en: 'Demo Bank B', ar: 'البنك التجريبي ب' },
    initials: 'BDB',
    theme: { primary: '#00695C', accent: '#FFFFFF', background: '#F4F7F6', surface: '#FFFFFF', text: '#12302B', textOnPrimary: '#FFFFFF', textOnAccent: '#00695C' },
    kiosk: { template: 'largeButtons', languages: ['fr', 'ar', 'en'], welcome: { fr: 'Bonjour !', en: 'Hello!', ar: 'أهلا وسهلا' } },
    nowServing: { fr: 'Votre tour', en: 'Your turn', ar: 'دوركم' },
  },
};

/** Build a demo profile zip, exactly as GET /client-profile/export would */
export function demoProfile(key) {
  const d = DEMO_PROFILES[key];
  const files = [];
  const assets = [];
  const asset = (id, kind, name, buffer) => {
    const mimeType = buffer[0] === 0x89 ? 'image/png' : 'image/svg+xml';
    assets.push({ id, kind, name, mimeType, sizeBytes: buffer.length, sha256: createHash('sha256').update(buffer).digest('hex'), language: null, url: `/api/v1/assets/${id}/file`, createdAt: new Date().toISOString() });
    files.push([`assets/${id}`, buffer]);
    return id;
  };
  const logo = asset(`ast_${key}_logo`, 'logo', `${d.initials} logo`, svgLogo(d.initials, d.theme.primary, '#FFFFFF'));
  const mono = asset(`ast_${key}_mono`, 'logoMono', `${d.initials} logo (light)`, svgLogo(d.initials, '#FFFFFF', d.theme.primary));
  const bg = asset(`ast_${key}_bg`, 'background', `${d.initials} background`, makePng(320, 180, hex(d.theme.background)));
  const settings = {
    'brand.name': d.name,
    'brand.logo': logo,
    'brand.logoMono': mono,
    'brand.background': bg,
    ...Object.fromEntries(Object.entries(d.theme).map(([k, v]) => [`theme.${k}`, v])),
    'kiosk.template': d.kiosk.template,
    'kiosk.languages': d.kiosk.languages,
    'kiosk.welcomeText': d.kiosk.welcome,
  };
  const texts = d.nowServing ? { 'tv.nowServing': d.nowServing } : {};
  const services = SERVICES.map(([, code, fr, en, ar, color], i) => ({ code, name: { fr, en, ar }, active: true, sortOrder: i, color, icon: null }));
  const profile = { format: 1, exportedAt: new Date().toISOString(), settings, texts, services, assets };
  return zip([['profile.json', JSON.stringify(profile, null, 2)], ...files]);
}
