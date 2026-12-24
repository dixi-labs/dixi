// cockpit-core/workspaces.ts — report sets («Workspaces»): how reports are laid out together. A set never grants access.

import type { Dict, User } from '../types/core.js';
import { ctx, books } from './books.js';
import { canView } from './access.js';

/** Groups in a set. Sets created before 30.11.2026 only have flat `items` — read as ONE
 *  unnamed group, so sets whose links were already sent keep working unchanged without manual fixes. */
function groupsOf(b: Dict) {
  if (b && Array.isArray(b.nhom) && b.nhom.length) {
    return b.nhom.map((g: Dict) => ({ ten: String((g && g.ten) || ''), items: ((g && g.items) || []).slice() }));
  }
  return [{ ten: '', items: ((b && b.items) || []).slice() }];
}
const flat = (gs: any[]) => gs.reduce((a: any, g: Dict) => a.concat(g.items), []);

/** Report sets, each filtered down to EXACTLY the reports this person may view. */
function listSets(user: User) {
  return Object.keys(books.bos).map((id) => {
    const b = books.bos[id] || {};
    // Drop codes deleted from the app first, then filter by the viewer's access.
    const groups = groupsOf(b).map((g: Dict) => ({ ten: g.ten, items: g.items.filter((rid: string | number) => ctx.state[rid]) }));
    // A group with no reports this person can view is dropped entirely — leaving an empty
    // group heading only makes people think they lost reports.
    const view = groups
      .map((g: Dict) => ({ ten: g.ten, items: g.items.filter((rid: string) => canView(user, rid)) }))
      .filter((g: Dict) => g.items.length);
    return {
      id, ten: b.ten || id, moTa: b.moTa || '', by: b.by || '', at: b.at || 0,
      nhom: view, items: flat(view),
      nhomAll: groups, itemsAll: flat(groups), soTat: flat(groups).length,
    };
  }).sort((a, b) => String(a.ten).localeCompare(String(b.ten), 'vi'));
}
/** One set, filtered by `user`'s access. Returns null when the set does not exist. */
function getSet(id: string, user: User) {
  if (!books.bos[id]) return null;
  return listSets(user).filter((x) => x.id === id)[0] || null;
}

export { listSets, getSet };
