// Resolve a generated type in its original macro scope. The type of the
// key comes from the expanded alias, never from the spelling of the alias.
import {ensure} from "./body-inputs";
import type {Row} from "./item-syntax";
import {members,method} from "./receiver-types";
import {pathAt,structure} from "./record-fields";
import {recordDeclarations,type RecordBinding} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";

function alias(b:RecordBinding){
  const {owner,name}=b,{tokens,items}=owner.source();
  const explicit=items.get(name);
  if(explicit)return explicit;
  for(let i=0;i<tokens.length;){
    if(tokens[i]==="#"&&tokens[i+1]==="!"){i=groupEnd(tokens,i+2);continue;}
    const end=itemEnd(tokens,i);
    ensure(end>i,"invalid alias declaration");
    const row=tokens.slice(i,end);i=end;
    const bang=row.indexOf("!");
    if(!row.includes(name)||bang<1||!["(","{","["].includes(row[bang+1]))continue;
    const {path,end:k}=pathAt(row);
    if(k!==bang)continue;
    const args=row.slice(k+2,groupEnd(row,k+1)-1);
    const expansion=owner.expand(path,args);
    if(!expansion)continue;
    const d=recordDeclarations(expansion).items.get(name);
    if(d)return d;
  }
}
function forwarded(base:RecordBinding,map:boolean){
  const {owner,name}=base;
  const record=owner.source().items.get(name);
  // Generic declaration, with the same type parameters as the inner
  // hash table and no alternate state controlling the lookup.
  ensure(record&&record.vis==="pub","expected generic collection");
  const m:Record<string,string>={type:name};
  ensure(shape(record.row.slice(record.start),map
    ?"struct @type < @key : Eq + Hash , @value > { @field : @inner < @key , @value > , }"
    :"struct @type < @key : Eq + Hash > { @field : @inner < @key > , }",m),"unsupported collection layout");
  const inner=owner.find([m.inner]);
  ensure(inner&&(map?inner.hashMap||inner.external==="rustc_hash::FxHashMap":
    inner.hashSet||inner.external==="rustc_hash::FxHashSet"),"invalid hash collection");
  const operation=map?"get":"contains";
  for(const d of owner.source().implementations){
    const open=d.row.indexOf("{",d.start);
    if(open<0||!shape(d.row.slice(d.start,open),map
      ?"impl < @key : Eq + Hash , @value > @type < @key , @value >"
      :"impl < @key : Eq + Hash > @type < @key >",{...m}))continue;
    for(const f of members(d.row,open)){
      if(f.row[f.start+1]!==operation)continue;
      const fn=method(f);
      ensure(fn?.body&&fn.receiver==="shared"&&f.vis==="pub"&&fn.params.length===1&&
        shape(fn.body,"self . @field . @call ( @arg )",{field:m.field,call:operation,arg:fn.params[0].name})&&
        fn.result.join("")===(map?"Option<&"+m.value+">":"bool"),"unverified forwarded lookup");
      return;
    }
  }
  throw SyntaxError("unresolved lookup "+operation);
}

export function indexAlias(b:RecordBinding){
  ensure(b.kind==="type"&&b.owner.local,"expected index alias");
  const d=alias(b);
  ensure(d&&d.vis==="pub"&&d.row[d.start]==="type"&&d.row[d.start+1]===b.name,"missing type expansion");
  const row=d.row.slice(d.start+2),eq=row.indexOf("="),map=eq!==0;
  const m:Record<string,string>={};
  ensure(!map||shape(row.slice(0,eq),"< @item >",m),"unsupported alias generic");
  const {path,end}=pathAt(row,eq+1);
  ensure(shape(row.slice(end),map?"< @key , @item > ;":"< @key > ;",m),"invalid collection arguments");
  const base=b.owner.find(path),key=b.owner.find([m.key]);
  ensure(base?.kind==="struct"&&base.owner.local&&key?.kind==="struct"&&key.owner.local,
    "unresolved collection");
  forwarded(base,map);
  const kd=key.owner.source().items.get(key.name);
  const fields=kd&&structure(kd);
  ensure(fields?.size===1&&kd?.attrs.some(a=>["Copy","Eq","Hash","PartialEq"].every(k=>a.includes(k))&&
    a[0]==="derive"),"expected Copy + Eq + Hash index key");
  const field=[...fields.values()][0];
  ensure(field.type.length===1&&field.vis==="pub"&&key.owner.find(field.type)?.indexType,
    "key must hold one public integer index");
  return {key,field:field.name,map};
}
