import assert from 'node:assert/strict';
import test from 'node:test';
import { CATALOG_OPTIONS } from '../Zavod/catalog-options.js';
import { baseline } from '../Zavod/store.js';
import { setupFor } from '../Zavod/setup-data.js';
import { restorePlanner } from '../Zavod/plan-ui.js';

// Технологічні-карти.pdf pp. 4, 6, 8, 10, 13, 18, 22, 24.
// Independent transcription [section, primary mandrel, die].
const pdf = {
  'pvs-380': [[0.5,1.1,1.9],[0.75,1.25,2.1],[1,1.35,2.2],[1.5,1.65,2.7],[2.5,2.1,3.4],[4,2.65,3.9],[6,3.2,4.5]],
  'vvg-066': [[1.5,1.4,2.45],[2.5,1.8,2.75],[4,2.3,3.4],[6,2.8,3.95]],
  'vvg-p-066': [[1.5,1.4,2.45],[2.5,1.8,2.75]],
  'pv1': [[1,1.25,2.4],[1.5,1.45,2.8],[2.5,1.85,3.4],[4,2.3,3.8],[6,2.8,4.4]],
  'pv3': [[0.5,1.1,2.2],[0.75,1.25,2.4],[1,1.3,2.4],[1.5,1.6,3],[2.5,2.15,3.7],[4,2.6,4.2],[6,3.1,4.7]],
  'pv5': [[0.5,1.1,2.2],[0.75,1.25,2.4],[1,1.35,2.4],[1.5,1.6,3],[2.5,2.15,3.7],[4,2.6,4.2],[6,3.1,4.7]],
  'vvg3': [[1,1.3,2.4],[1.5,1.65,2.7],[2.5,2.2,3.25],[4,2.7,3.9],[6,3.2,4.4]],
  'h07v-u': [[0.5,0.9,2.1],[0.75,1.05,2.25],[1,1.2,2.4],[1.5,1.45,2.8],[2.5,1.8,3.4],[4,2.3,3.8],[6,2.8,4.3]],
  'h07v-r': [[0.5,1,2.1],[0.75,1.3,2.4],[1,1.35,2.5],[1.5,1.6,2.9],[2.5,2.3,3.82],[4,2.6,4.1],[6,3.2,4.6]],
  'h07v-k': [[0.5,1,2.2],[0.75,1.25,2.4],[1,1.35,2.5],[1.5,1.65,2.95],[2.5,2.1,3.6],[4,2.6,4.2],[6,3.2,4.7]],
  'ysly-shared': [[0.5,1,1.7],[0.75,1.2,1.9],[1,1.3,2],[1.5,1.6,2.33],[2.5,2.1,3],[4,2.6,3.5],[6,3.2,4.25]],
  'h03-en': [[0.5,1,1.9],[0.75,1.25,2.1],[1,1.35,2.4],[1.5,1.65,2.9],[2.5,2.15,3.6]],
  'h05-en': [[0.75,1.25,2.3],[1,1.35,2.4],[1.5,1.65,2.9],[2.5,2.15,3.6],[4,2.65,4.1],[6,3.2,4.6]],
  'cykyl-u': [[1.5,1.5,2.5],[2.5,1.8,3.1],[4,2.3,3.6]],
  'cykyl-f-geometry': [[0.75,1.2,2.3],[1,1.3,2.4],[1.5,1.6,2.7],[2.5,2.1,3.4],[4,2.6,3.9]],
};

test('PDF tooling is identical in both modes for every covered brand and section', () => {
  const catalog = baseline();
  let count = 0;
  assert.equal(Object.values(pdf).flat().length, 84);
  for (const option of CATALOG_OPTIONS.filter(o => pdf[o.cardId])) {
    for (const section of option.sections) {
      const [,dorn,matrix] = pdf[option.cardId].find(row => row[0] === section);
      for (const mode of ['single','dual']) {
        const info = setupFor(option.id, section, catalog, 'blue', {mode, allowColorOverride:true});
        for (const source of [info.reference,info.effective]) {
          assert.deepEqual([source.dorn,source.matrix], [dorn,matrix], [option.id,section,mode].join('/'));
        }
        assert.deepEqual([info.sources.dorn,info.sources.matrix], ['reference','reference']);
        count++;
      }
    }
  }
  assert.equal(count,624);
});

test('bare H05VV-F 1 routes to EN while explicit YSLY preserves its own sheet and handwriting', () => {
  for (const id of ['h05vv-f','H05VV-F','h05-en--h05vv-f']) {
    const info = setupFor(id,1,baseline(),'black');
    assert.deepEqual([info.card.profile.page,info.effective.dorn,info.effective.matrix],[22,1.35,2.4]);
  }
  const shared = setupFor('ysly-shared--h05vv-f',1,baseline(),'black');
  assert.deepEqual([shared.card.profile.page,shared.effective.dorn,shared.effective.matrix],[18,1.3,2]);
  assert.equal(shared.practical.matrix,2.1);
  const state = {cableId:'h05-en--h05vv-f',section:1};
  const job = { id:'legacy', cableId:'h05vv-f', section:1, colors:['black'], lengthsText:'1' };
  restorePlanner({jobs:[job],drums:[{...job,color:'black',length:'1000'}]},state);
  assert.equal(state.jobs[0].cableId,state.cableId);
  assert.equal(state.drums[0].cableId,state.cableId);
});
