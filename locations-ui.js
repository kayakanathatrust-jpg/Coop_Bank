/* =========================================================================
 * Sahakara ERP v7.0 — Shared Location Picker & Master UI (locations-ui.js v2)
 * FIXES:
 *   1. Role space-to-underscore normalization ('SUPER ADMIN' === 'SUPER_ADMIN')
 *      so District / Taluk / Panchayath / Village '+' Add buttons show reliably!
 *   2. Built-in Vijayanagara taluks seed + Karnataka 31 Districts fallback.
 *
 * SECTIONS INDEX (Ctrl+F to jump directly):
 *   - HEAD 1 : Seed Data & Helpers (1.1 Districts/Taluks, 1.2 Role/Norm, 1.3 Fetch)
 *   - HEAD 2 : Cascading Picker & Quick-Add Modal (2.1 Modal, 2.2 mount())
 * ========================================================================= */
(function () {
  /* === HEAD 1: SEED DATA & HELPERS === */

  /* --- 1.1: KARNATAKA 31 DISTRICTS + KEY TALUK SEED --- */
  const KA_31_DISTRICTS = [
    'Bagalkot','Ballari','Belagavi','Bengaluru Rural','Bengaluru Urban',
    'Bidar','Chamarajanagar','Chikkaballapur','Chikkamagaluru','Chitradurga',
    'Dakshina Kannada','Davanagere','Dharwad','Gadag','Hassan','Haveri',
    'Kalaburagi','Kodagu','Kolar','Koppal','Mandya','Mysuru','Raichur',
    'Ramanagara','Shivamogga','Tumakuru','Udupi','Uttara Kannada',
    'Vijayanagara','Vijayapura','Yadgir'
  ];

  const EXTRA_TALUKS_SEED = {
    'Vijayanagara': ['Hagaribommanahalli', 'Harapanahalli', 'Hoovina Hadagali', 'Hosapete', 'Kotturu', 'Kudligi'],
    'Ballari': ['Ballari', 'Kampli', 'Kurugodu', 'Sandur', 'Siruguppa'],
    'Koppal': ['Gangavathi', 'Kanakagiri', 'Karatagi', 'Koppal', 'Kukanoor', 'Kushtagi', 'Yelburga']
  };

  const state = { loaded: false, loading: null, rows: [], role: '' };

  /* --- 1.2: NORMALIZATION, ESCAPE & ROLE CHECK --- */
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;')
      .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function norm(v) {
    return String(v == null ? '' : v).trim().toLowerCase().replace(/\s+/g, ' ');
  }

  function uniqSorted(arr) {
    const map = new Map();
    arr.forEach(function (item) {
      const clean = String(item || '').trim().replace(/\s+/g, ' ');
      if (!clean) return;
      const k = norm(clean);
      if (!map.has(k)) map.set(k, clean);
    });
    return Array.from(map.values()).sort(function (a, b) { return a.localeCompare(b); });
  }

  /* FIXED: Normalizes 'SUPER ADMIN' -> 'SUPER_ADMIN' */
  function getUserRole() {
    const u = window.kt7User || window.KT7_USER || window.currentUser || {};
    let raw = u.role || u.Role || u.designation || state.role || '';
    if (!raw) {
      try {
        const s = JSON.parse(localStorage.getItem('kt7_session') || 'null');
        const su = (s && (s.user || s)) || {};
        raw = su.role || su.designation || '';
      } catch (e) {}
    }
    return String(raw || '').toUpperCase().trim().replace(/\s+/g, '_');
  }

  function canAddLevel(level) {
    const r = getUserRole();
    const superSet   = ['SUPER_ADMIN', 'PLATFORM_OWNER', 'STATE_ADMIN', 'ADMIN'];
    const distSet    = superSet.concat(['DISTRICT_ADMIN']);
    const talukSet   = distSet.concat(['TALUK_MANAGER', 'MANAGER', 'PRESIDENT', 'SECRETARY']);
    const villageSet = talukSet.concat(['PIGMY_AGENT', 'AGENT', 'COLLECTOR', 'CLERK', 'STAFF']);

    if (!r) return false;
    if (level === 'DISTRICT')   return superSet.indexOf(r) >= 0;
    if (level === 'TALUK')      return distSet.indexOf(r) >= 0;
    if (level === 'PANCHAYATH') return talukSet.indexOf(r) >= 0;
    if (level === 'VILLAGE')    return villageSet.indexOf(r) >= 0;
    return false;
  }

  function readSeedObject() {
    return window.KT7_KA_LOCATIONS ||
           window.KT_LOCATIONS_KA ||
           window.KARNATAKA_LOCATIONS ||
           window.KT_KA_LOCATIONS ||
           null;
  }

  function getSeedDistricts() {
    const seed = readSeedObject();
    if (seed && typeof seed === 'object') {
      if (Array.isArray(seed.districts) && seed.districts.length) return seed.districts;
      const keys = Object.keys(seed);
      if (keys.length >= 20) return keys;
    }
    return KA_31_DISTRICTS;
  }

  function getSeedTaluks(district) {
    if (!district) return [];
    const dk = norm(district);
    const out = [];
    const seed = readSeedObject();
    if (seed && typeof seed === 'object') {
      const map = (seed.taluks && typeof seed.taluks === 'object') ? seed.taluks : seed;
      Object.keys(map).forEach(function (k) {
        if (norm(k) === dk && Array.isArray(map[k])) out.push.apply(out, map[k]);
      });
    }
    Object.keys(EXTRA_TALUKS_SEED).forEach(function (k) {
      if (norm(k) === dk) out.push.apply(out, EXTRA_TALUKS_SEED[k]);
    });
    return out;
  }

  function normalizeRow(r) {
    return {
      district: String(r.district || r.District || '').trim(),
      taluk: String(r.taluk || r.Taluk || '').trim(),
      panchayath: String(r.panchayath || r.panchayath_city || r.Panchayath_City || r.Panchayath || '').trim(),
      village: String(r.village || r.village_ward || r.Village_Ward || r.Village || '').trim(),
      level: String(r.level || r.Level || '').toUpperCase().trim(),
      status: String(r.status || r.Status || 'ACTIVE').toUpperCase().trim()
    };
  }

  /* --- 1.3: FETCH & CACHE LOCATION_MASTERS --- */
  async function loadLocations(force) {
    if (state.loaded && !force) return state.rows;
    if (state.loading && !force) return state.loading;

    state.loading = (async function () {
      try {
        const res = await window.kt7Api('getLocationsBundleV7', {});
        const list = (res && (res.locations || res.rows || res.data)) || [];
        state.rows = Array.isArray(list) ? list.map(normalizeRow).filter(function (r) { return r.status !== 'INACTIVE'; }) : [];
        if (res && res.role) state.role = res.role;
        state.loaded = true;
      } catch (err) {
        console.warn('Locations fetch fallback to Karnataka seed:', err);
        state.loaded = true;
      } finally {
        state.loading = null;
      }
      return state.rows;
    })();

    return state.loading;
  }

  function getDistricts() {
    return uniqSorted(getSeedDistricts().concat(state.rows.map(function (r) { return r.district; })));
  }

  function getTaluks(district) {
    if (!district) return [];
    const dk = norm(district);
    return uniqSorted(getSeedTaluks(district).concat(
      state.rows.filter(function (r) { return norm(r.district) === dk; }).map(function (r) { return r.taluk; })
    ));
  }

  function getPanchayaths(district, taluk) {
    if (!district || !taluk) return [];
    const dk = norm(district), tk = norm(taluk);
    return uniqSorted(
      state.rows.filter(function (r) { return norm(r.district) === dk && norm(r.taluk) === tk; })
        .map(function (r) { return r.panchayath; })
    );
  }

  function getVillages(district, taluk, panchayath) {
    if (!district || !taluk || !panchayath) return [];
    const dk = norm(district), tk = norm(taluk), pk = norm(panchayath);
    return uniqSorted(
      state.rows.filter(function (r) { return norm(r.district) === dk && norm(r.taluk) === tk && norm(r.panchayath) === pk; })
        .map(function (r) { return r.village; })
    );
  }

  function fillSelect(sel, items, selected, placeholder) {
    const sk = norm(selected);
    const opts = ['<option value="">' + esc(placeholder) + '</option>'];
    items.forEach(function (item) {
      const hit = sk && norm(item) === sk ? ' selected' : '';
      opts.push('<option value="' + esc(item) + '"' + hit + '>' + esc(item) + '</option>');
    });
    sel.innerHTML = opts.join('');
    if (selected && !items.some(function (i) { return norm(i) === sk; })) {
      const opt = document.createElement('option');
      opt.value = selected;
      opt.textContent = selected + ' (existing)';
      opt.selected = true;
      sel.appendChild(opt);
    }
  }

  /* === HEAD 2: CASCADING PICKER & QUICK-ADD MODAL === */

  /* --- 2.1: ROLE-GATED QUICK-ADD MODAL (saveLocationV7) --- */
  function showQuickAddModal(level, parent, onSaved) {
    const old = document.getElementById('kt7-loc-modal');
    if (old) old.remove();

    const labels = {
      DISTRICT: 'New District',
      TALUK: 'New Taluk under ' + parent.district,
      PANCHAYATH: 'New Panchayath / City under ' + parent.taluk,
      VILLAGE: 'New Village / Ward under ' + parent.panchayath
    };

    const modal = document.createElement('div');
    modal.id = 'kt7-loc-modal';
    modal.style.cssText = 'position:fixed;inset:0;background:rgba(15,23,42,.55);z-index:9999;display:flex;align-items:center;justify-content:center;padding:16px;';
    modal.innerHTML =
      '<div style="background:#fff;border-radius:12px;max-width:420px;width:100%;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,.25);">' +
        '<h3 style="margin:0 0 6px;font-size:16px;color:#0f172a;">+ Add ' + esc(labels[level] || level) + '</h3>' +
        '<div style="font-size:12px;color:#64748b;margin-bottom:12px;">Spelling lock enabled — duplicate names (e.g., Bellari / Ballari) are blocked.</div>' +
        '<label style="display:block;font-size:12px;font-weight:700;margin-bottom:4px;">Standard Name *</label>' +
        '<input id="kt7-loc-new-name" type="text" placeholder="Enter exact standard name" style="width:100%;box-sizing:border-box;padding:10px;border:1px solid #cbd5e1;border-radius:8px;font-size:14px;">' +
        '<div id="kt7-loc-err" style="color:#b91c1c;font-size:12px;margin-top:8px;min-height:16px;"></div>' +
        '<div style="display:flex;gap:8px;justify-content:flex-end;margin-top:14px;">' +
          '<button type="button" id="kt7-loc-cancel" style="padding:8px 14px;border:1px solid #cbd5e1;background:#fff;border-radius:8px;cursor:pointer;font-weight:600;">Cancel</button>' +
          '<button type="button" id="kt7-loc-save" style="padding:8px 16px;border:none;background:#0f766e;color:#fff;font-weight:700;border-radius:8px;cursor:pointer;">Save Location</button>' +
        '</div>' +
      '</div>';
    document.body.appendChild(modal);

    const inp = modal.querySelector('#kt7-loc-new-name');
    const errEl = modal.querySelector('#kt7-loc-err');
    const saveBtn = modal.querySelector('#kt7-loc-save');
    inp.focus();

    modal.querySelector('#kt7-loc-cancel').onclick = function () { modal.remove(); };
    modal.onclick = function (e) { if (e.target === modal) modal.remove(); };
    inp.onkeydown = function (e) { if (e.key === 'Enter') { e.preventDefault(); saveBtn.click(); } };

    saveBtn.onclick = async function () {
      const name = inp.value.trim().replace(/\s+/g, ' ');
      if (!name) { errEl.textContent = 'Please enter a valid name.'; return; }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      errEl.textContent = '';

      try {
        const payload = {
          level: level,
          name: name,
          district: level === 'DISTRICT' ? name : parent.district,
          taluk: level === 'TALUK' ? name : (parent.taluk || ''),
          panchayathCity: level === 'PANCHAYATH' ? name : (parent.panchayath || ''),
          panchayath_city: level === 'PANCHAYATH' ? name : (parent.panchayath || ''),
          villageWard: level === 'VILLAGE' ? name : '',
          village_ward: level === 'VILLAGE' ? name : ''
        };
        const res = await window.kt7Api('saveLocationV7', payload);
        if (res && res.ok === false) throw new Error(res.message || res.error || 'Could not save location');

        state.rows.push(normalizeRow(payload));
        if (window.kt7MarkDirty) window.kt7MarkDirty('locations');
        modal.remove();
        onSaved(name);
      } catch (err) {
        errEl.textContent = err.message || String(err);
        saveBtn.disabled = false;
        saveBtn.textContent = 'Save Location';
      }
    };
  }

  /* --- 2.2: MOUNT 4 LOCKED CASCADING DROPDOWNS --- */
  async function mount(container, opts) {
    opts = opts || {};
    const el = typeof container === 'string' ? document.querySelector(container) : container;
    if (!el) return null;

    const p = opts.prefix || ('loc_' + Math.random().toString(36).slice(2, 7));
    const req = opts.required !== false;
    const allowAdd = opts.allowQuickAdd !== false;
    const vals = opts.values || {};
    const star = req ? ' *' : '';

    const addBtnStyle = 'border:1px solid #0f766e;background:#f0fdfa;color:#0f766e;border-radius:8px;padding:0 11px;font-size:15px;font-weight:800;cursor:pointer;white-space:nowrap;flex-shrink:0;';
    const selectStyle = 'width:100%;padding:8.5px 10px;border:1px solid #cbd5e1;border-radius:8px;background:#fff;font-size:13px;min-width:0;';
    const labelStyle = 'display:block;font-size:11.5px;font-weight:700;color:#475569;margin-bottom:3px;';

    el.innerHTML =
      '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;">' +
        '<div><label style="' + labelStyle + '">District' + star + '</label><div style="display:flex;gap:5px;">' +
          '<select id="' + p + '_dist" ' + (req ? 'required' : '') + ' style="' + selectStyle + '"></select>' +
          (allowAdd && canAddLevel('DISTRICT') ? '<button type="button" id="' + p + '_add_dist" title="Add District" style="' + addBtnStyle + '">+</button>' : '') +
        '</div></div>' +
        '<div><label style="' + labelStyle + '">Taluk' + star + '</label><div style="display:flex;gap:5px;">' +
          '<select id="' + p + '_taluk" ' + (req ? 'required' : '') + ' style="' + selectStyle + '" disabled></select>' +
          (allowAdd && canAddLevel('TALUK') ? '<button type="button" id="' + p + '_add_taluk" title="Add Taluk" style="' + addBtnStyle + '">+</button>' : '') +
        '</div></div>' +
        '<div><label style="' + labelStyle + '">Panchayath / City' + star + '</label><div style="display:flex;gap:5px;">' +
          '<select id="' + p + '_panch" ' + (req ? 'required' : '') + ' style="' + selectStyle + '" disabled></select>' +
          (allowAdd && canAddLevel('PANCHAYATH') ? '<button type="button" id="' + p + '_add_panch" title="Add Panchayath/City" style="' + addBtnStyle + '">+</button>' : '') +
        '</div></div>' +
        '<div><label style="' + labelStyle + '">Village / Ward' + star + '</label><div style="display:flex;gap:5px;">' +
          '<select id="' + p + '_vill" ' + (req ? 'required' : '') + ' style="' + selectStyle + '" disabled></select>' +
          (allowAdd && canAddLevel('VILLAGE') ? '<button type="button" id="' + p + '_add_vill" title="Add Village/Ward" style="' + addBtnStyle + '">+</button>' : '') +
        '</div></div>' +
      '</div>';

    const selD = el.querySelector('#' + p + '_dist');
    const selT = el.querySelector('#' + p + '_taluk');
    const selP = el.querySelector('#' + p + '_panch');
    const selV = el.querySelector('#' + p + '_vill');

    const getValues = function () {
      return {
        district: selD.value.trim(),
        taluk: selT.value.trim(),
        panchayath_city: selP.value.trim(),
        village_ward: selV.value.trim()
      };
    };

    const notify = function () {
      if (typeof opts.onChange === 'function') opts.onChange(getValues());
    };

    function syncDistricts(targetD, targetT, targetP, targetV) {
      fillSelect(selD, getDistricts(), targetD || '', '-- Select District --');
      syncTaluks(targetT, targetP, targetV);
    }

    function syncTaluks(targetT, targetP, targetV) {
      const d = selD.value;
      selT.disabled = !d;
      fillSelect(selT, getTaluks(d), targetT || '', d ? '-- Select Taluk --' : 'Select District first');
      syncPanchayaths(targetP, targetV);
    }

    function syncPanchayaths(targetP, targetV) {
      const d = selD.value, t = selT.value;
      selP.disabled = !(d && t);
      fillSelect(selP, getPanchayaths(d, t), targetP || '', t ? '-- Select Panchayath/City --' : 'Select Taluk first');
      syncVillages(targetV);
    }

    function syncVillages(targetV) {
      const d = selD.value, t = selT.value, pa = selP.value;
      selV.disabled = !(d && t && pa);
      fillSelect(selV, getVillages(d, t, pa), targetV || '', pa ? '-- Select Village/Ward --' : 'Select Panchayath first');
    }

    selD.onchange = function () { syncTaluks('', '', ''); notify(); };
    selT.onchange = function () { syncPanchayaths('', ''); notify(); };
    selP.onchange = function () { syncVillages(''); notify(); };
    selV.onchange = notify;

    const bindAdd = function (id, level) {
      const btn = el.querySelector('#' + p + '_add_' + id);
      if (!btn) return;
      btn.onclick = function () {
        const cur = getValues();
        if (level === 'TALUK' && !cur.district) return alert('Select District first.');
        if (level === 'PANCHAYATH' && (!cur.district || !cur.taluk)) return alert('Select District & Taluk first.');
        if (level === 'VILLAGE' && (!cur.district || !cur.taluk || !cur.panchayath_city)) return alert('Select District, Taluk & Panchayath first.');
        showQuickAddModal(level, {
          district: cur.district,
          taluk: cur.taluk,
          panchayath: cur.panchayath_city
        }, function (addedName) {
          if (level === 'DISTRICT')   syncDistricts(addedName, '', '', '');
          if (level === 'TALUK')      syncTaluks(addedName, '', '');
          if (level === 'PANCHAYATH') syncPanchayaths(addedName, '');
          if (level === 'VILLAGE')    syncVillages(addedName);
          notify();
        });
      };
    };

    bindAdd('dist', 'DISTRICT');
    bindAdd('taluk', 'TALUK');
    bindAdd('panch', 'PANCHAYATH');
    bindAdd('vill', 'VILLAGE');

    syncDistricts(vals.district, vals.taluk, vals.panchayath_city, vals.village_ward);
    await loadLocations(false);
    const cur = getValues();
    syncDistricts(
      cur.district || vals.district,
      cur.taluk || vals.taluk,
      cur.panchayath_city || vals.panchayath_city,
      cur.village_ward || vals.village_ward
    );

    return {
      getValues: getValues,
      setValues: function (v) {
        v = v || {};
        syncDistricts(v.district || '', v.taluk || '', v.panchayath_city || v.panchayath || '', v.village_ward || v.village || '');
      },
      reset: function () { syncDistricts('', '', '', ''); },
      refresh: async function () {
        await loadLocations(true);
        const c = getValues();
        syncDistricts(c.district, c.taluk, c.panchayath_city, c.village_ward);
      }
    };
  }

  window.kt7LocPicker = {
    loadLocations: loadLocations,
    getDistricts: getDistricts,
    getTaluks: getTaluks,
    getPanchayaths: getPanchayaths,
    getVillages: getVillages,
    mount: mount,
    canAddLevel: canAddLevel
  };
})();
