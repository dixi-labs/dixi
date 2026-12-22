'use strict';
// cockpit-core/workspaces.js — report sets («Workspaces»): how reports are laid out together. A set never grants access.
const { ctx, books } = require('./books.js');
const { canView } = require('./access.js');

/** Groups in a set. Sets created before 30.11.2026 only have flat `items` — read as ONE
 *  unnamed group, so sets whose links were already sent keep working unchanged without manual fixes. */
function groupsOf(b) {
  if (b && Array.isArray(b.nhom) && b.nhom.length) {
    return b.nhom.map((g) => ({ ten: String((g && g.ten) || ''), items: ((g && g.items) || []).slice() }));
  }
  return [{ ten: '', items: ((b && b.items) || []).slice() }];
}
const flat = (gs) => gs.reduce((a, g) => a.concat(g.items), []);

/** Report sets, each filtered down to EXACTLY the reports this person may view. */
function listSets(user) {
  return Object.keys(books.bos).map((id) => {
    const b = books.bos[id] || {};
    // Drop codes deleted from the app first, then filter by the viewer's access.
    const groups = groupsOf(b).map((g) => ({ ten: g.ten, items: g.items.filter((rid) => ctx.state[rid]) }));
    // A group with no reports this person can view is dropped entirely — leaving an empty
    // group heading only makes people think they lost reports.
    const view = groups
      .map((g) => ({ ten: g.ten, items: g.items.filter((rid) => canView(user, rid)) }))
      .filter((g) => g.items.length);
    return {
      id, ten: b.ten || id, moTa: b.moTa || '', by: b.by || '', at: b.at || 0,
      nhom: view, items: flat(view),
      nhomAll: groups, itemsAll: flat(groups), soTat: flat(groups).length,
    };
  }).sort((a, b) => String(a.ten).localeCompare(String(b.ten), 'vi'));
}
/** One set, filtered by `user`'s access. Returns null when the set does not exist. */
function getSet(id, user) {
  if (!books.bos[id]) return null;
  return listSets(user).filter((x) => x.id === id)[0] || null;
}

module.exports = { listSets, getSet };
