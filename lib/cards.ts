import type {Paper} from './science';

// A versioned, fixed seed keeps a card's appearance independent of edited titles.
function hash(value:string) {let result=2166136261;for(const c of value)result=Math.imul(result^c.charCodeAt(0),16777619);return result>>>0;}

export const STACK_KEY = 'paper-girl:cards:v1';
export const validCardId = (id: unknown):id is string => typeof id==='string' && /^PMC\d{1,12}$/.test(id);
export function cardDesign(paper: Pick<Paper, 'pmcid'|'title'>) {
  const n = hash('paper-girl-card-v1:' + paper.pmcid);
  const colors = ['#efadc8','#b8d6b7','#c3b8ef','#f0cf92','#a5d6df','#efb6a3'];
  const art = ['curious-brain.png','ecology-friends.png','cosmic-curiosity.png'][hash(paper.pmcid+':mascot')%3];
  return {number: `PG-${paper.pmcid.slice(3)}`, color:colors[n % colors.length], art, rotation:(n % 7)-3, constellation:Array.from({length:9},(_,i)=>({x:5+hash(`${paper.pmcid}:${i}:x`)%90,y:5+hash(`${paper.pmcid}:${i}:y`)%90}))};
}
export function cardLink(pmcid: string, origin: string) {
  if (!validCardId(pmcid)) throw new Error('Invalid card number.');
  const url = new URL(origin); url.search = ''; url.hash = ''; url.searchParams.set('card',pmcid); return url.href;
}
export function addCard(stack: Paper[], paper: Paper) {
  return normalizeStack([paper,...stack]);
}
export function isSavedPaper(value:unknown):value is Paper {
  if(!value || typeof value!=='object' || Array.isArray(value))return false;
  const paper=value as Record<string,unknown>;
  const strings=['pmid','doi','title','authors','journal','publicationDate','articleUrl','fullTextUrl','summaryLabel','abstract','licenseUrl','copyright'];
  const optionalStrings=['topic','headline','takeaway','caveat','hook','explanation','importance','discipline'];
  return validCardId(paper.pmcid) && strings.every(key=>typeof paper[key]==='string') && !!(paper.title as string).trim()
    && optionalStrings.every(key=>paper[key]===undefined||typeof paper[key]==='string')
    && ['articleUrl','fullTextUrl','licenseUrl'].every(key=>paper[key]===''||/^https?:\/\//.test(paper[key] as string))
    && (paper.plainParagraphs===undefined||(Array.isArray(paper.plainParagraphs)&&paper.plainParagraphs.every(p=>typeof p==='string')))
    && typeof paper.year==='number' && Number.isFinite(paper.year) && paper.year>=0 && paper.year<=9999
    && Array.isArray(paper.summaryParagraphs) && paper.summaryParagraphs.every(p=>typeof p==='string');
}
export function normalizeStack(value:unknown):Paper[] {
  if(!Array.isArray(value))return [];
  const ids=new Set<string>();
  return value.filter((paper):paper is Paper=>{if(!isSavedPaper(paper)||ids.has(paper.pmcid))return false;ids.add(paper.pmcid);return true;});
}
export function readStack(): Paper[] {
  try {return normalizeStack(JSON.parse(localStorage.getItem(STACK_KEY)||'[]'));} catch {return [];}
}
