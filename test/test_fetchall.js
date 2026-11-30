/* fetchAll 的分頁對帳測試
   跑法：node test/test_fetchall.js      （只要有 node，不需要 npm install）

   為什麼有這支測試：fetchAll 只用 seq 排序時漏掉 38 筆 seq=7 的任務，
   漏了三個多月才被發現，因為漏列不會報錯，畫面只是少幾行。
   這支測試固定住兩件事：排序鍵要唯一、讀完要跟資料庫筆數對帳。 */
const fs = require('fs'), path = require('path');

// 直接從 index.html 抽出 fetchAll，測到的就是正式在跑的那份
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const start = html.indexOf('async function fetchAll(table, order, asc){');
if(start < 0) { console.error('在 index.html 裡找不到 fetchAll'); process.exit(1); }
let depth = 0, end = start;
for(;; end++){
  if(html[end] === '{') depth++;
  else if(html[end] === '}' && --depth === 0){ end++; break; }
}
const fetchAll = eval('(' + html.slice(start, end).replace(/^async function fetchAll/, 'async function') + ')');

// 排序鍵必須含唯一欄位，否則分頁會漏列
const src = html.slice(start, end);
if(!/\.order\("id"/.test(src)){
  console.error('FAIL fetchAll 的分頁少了 id 當第二排序鍵，跨頁會漏列');
  process.exit(1);
}
console.log('  OK   分頁有 id 當第二排序鍵');
let pass=1, fail=0;   // 第 1 項是上面的排序鍵檢查
function ok(n,c){ c?(pass++,console.log('  OK   '+n)):(fail++,console.log('  FAIL '+n)); }

// 假的 supabase client。scenario 決定每一頁回什麼
function makeSb(pages, count){
  let call=0;
  return { from(){ const q={
    select(){return q;}, order(){return q;},
    range(from){ const page = pages[call++] || []; 
      return Promise.resolve({data: page, error: null, count}); }
  }; return q; } };
}
const N=1000;
const rows=n=>Array.from({length:n},(_,i)=>({id:'id'+i}));

(async()=>{
  // 1. 正常：兩頁剛好等於總數
  global.sb = makeSb([rows(N), rows(5).map(r=>({id:'x'+r.id}))], N+5);
  let r = await fetchAll('t','seq',true);
  ok('正常兩頁 → 回傳 1005 筆', r.length===N+5);

  // 2. 單頁
  global.sb = makeSb([rows(12)], 12);
  ok('單頁 → 12 筆', (await fetchAll('t','seq',true)).length===12);

  // 3. 漏列：兩次都對不上 → 要丟錯
  global.sb = makeSb([rows(N), rows(3).map(r=>({id:'x'+r.id})), rows(N), rows(3).map(r=>({id:'x'+r.id}))], N+5);
  try{ await fetchAll('t','seq',true); ok('漏列 → 應該丟錯',false); }
  catch(e){ ok('漏列 → 丟錯：'+e.message.slice(0,40), /讀取不完整/.test(e.message)); }

  // 4. 第一次漏、重讀就對 → 不該丟錯（排除同時有人新增的誤報）
  global.sb = makeSb([rows(N), rows(3).map(r=>({id:'x'+r.id})),   // 第一輪 1003
                      rows(N), rows(5).map(r=>({id:'x'+r.id}))],  // 第二輪 1005
                     N+5);
  try{ r=await fetchAll('t','seq',true); ok('重讀後對上 → 不丟錯，1005 筆', r.length===N+5); }
  catch(e){ ok('重讀後對上 → 不丟錯',false); }

  // 5. 跨頁重複同一列 → 去重後不變成兩筆
  const dup=[...rows(N)]; dup[N-1]={id:'dupe'};
  global.sb = makeSb([dup, [{id:'dupe'},{id:'last'}]], N+1);
  r = await fetchAll('t','seq',true);
  ok('跨頁重複 → 去重成 1001 筆、無重複 id',
     r.length===N+1 && new Set(r.map(x=>x.id)).size===r.length);

  // 6. count 拿不到（null）→ 不要誤報
  global.sb = makeSb([rows(7)], null);
  ok('count 為 null → 照樣回傳 7 筆', (await fetchAll('t','seq',true)).length===7);

  console.log('\n通過 '+pass+'，失敗 '+fail);
  process.exit(fail?1:0);
})();
