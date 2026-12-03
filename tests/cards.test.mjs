import test from 'node:test';
import assert from 'node:assert/strict';
import {addCard,cardDesign,cardLink,normalizeStack,validCardId} from '../lib/cards.ts';

const paper={pmcid:'PMC123456',pmid:'123456',doi:'10.7554/eLife.123456',title:'A curious discovery',authors:'Researcher',journal:'eLife',year:2026,publicationDate:'2026-01-01',articleUrl:'https://elifesciences.org/articles/123456',fullTextUrl:'https://europepmc.org/articles/PMC123456',summaryLabel:'eLife digest',summaryParagraphs:['A research summary.'],abstract:'',licenseUrl:'https://creativecommons.org/licenses/by/4.0/',copyright:'The authors'};

test('a card keeps its design when its title is edited or loaded on another device',()=>{
  assert.deepEqual(cardDesign(paper),cardDesign({...paper,title:'Brain memory plant climate'}));
  assert.notDeepEqual(cardDesign(paper),cardDesign({...paper,pmcid:'PMC123457'}));
});

test('card counters ignore duplicates and damaged browser entries',()=>{
  const cards=normalizeStack([paper,paper,null,{...paper,pmcid:'invalid'},{...paper,doi:null},{...paper,summaryParagraphs:[4]},{...paper,pmcid:'PMC123457'}]);
  assert.deepEqual(cards.map(p=>p.pmcid),['PMC123456','PMC123457']);
  assert.deepEqual(normalizeStack({cards:[paper]}),[]);
});

test('collecting or importing a card repeatedly counts it once',()=>{
  let stack=[];
  for(let i=0;i<4;i++)stack=addCard(stack,paper);
  assert.equal(stack.length,1);
  const updated={...paper,title:'Corrected title'};
  assert.deepEqual(addCard([...stack,paper],updated),[updated]);
});

test('share links retain the deployed path and remove unrelated queries and fragments',()=>{
  assert.equal(cardLink(paper.pmcid,'https://findastra.github.io/paper-girl/?card=PMC9&other=secret#access_token=private'),'https://findastra.github.io/paper-girl/?card=PMC123456');
});

test('card identifiers reject query injection and non-string browser data',()=>{
  for(const id of ['PMC1&next=elsewhere','PMC','123',null,{},'PMC1234567890123'])assert.equal(validCardId(id),false);
  assert.throws(()=>cardLink('PMC1&next=elsewhere','https://findastra.github.io/paper-girl/'),/Invalid card/);
});
