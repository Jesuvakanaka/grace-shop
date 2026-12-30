for w in a b; do curl -s --noproxy '*' -H "host: $w.s01.example" localhost:4099/api/public/products > /tmp/load/$w.json; done
node -e "
const f=require('fs');const o={};for(const w of ['a','b']){const t=f.readFileSync('/tmp/load/'+w+'.json','utf8');const j=JSON.parse(t);const l=j.products||j.items||j;console.log(w,l.length,t.length);o[w]=l.map(p=>({slug:p.slug,img:(JSON.stringify(p).match(/\/api\/images\/public\/[^\"? ,]+/)||[])[0]+'?w=480'}))}f.writeFileSync('/tmp/load/slugs.json',JSON.stringify(o));console.log(o.a[0])"
