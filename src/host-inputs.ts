import {parts,type Row} from "./item-syntax";
import {decl,formals,type Type} from "./receiver-types";
import {recordFields} from "./record-fields";
import {type RecordBinding,type RecordScope} from "./record-index";
import {copied} from "./input-traits";
import {inputType,parameters} from "./input-shapes";

// Check the actual alias and both dependency owners. The standard adapter
// cannot implement equality for arbitrary structs, custom Eq or large ints.
function integer(t:Type){
  return !t.borrow&&!t.args.length&&(t.binding?!!t.binding.indexType:/^[iu](8|16|32)$/.test(t.name));
}
function indexKey(t:Type){
  if(integer(t))return true;
  const b=t.binding;
  if(!b||b.kind!=="struct"||t.borrow||t.args.length||!copied(t))return false;
  const d=decl(b),{end}=formals(b);
  if(d.row[end]!=="{"||!["Eq","PartialEq"].every(name=>b.owner.prelude(name)&&d.attrs.some(a=>
      a[0]==="derive"&&parts(a.slice(2,-1)).some(p=>p.length===1&&p[0]===name))))return false;
  const fields=recordFields(d.row.slice(end+1,-1));
  return !!fields.size&&[...fields.values()].every(f=>integer(inputType(b.owner,f.type,parameters([]))));
}

export function indexMapAlias(b:RecordBinding){
  if(b.kind!=="type")return false;
  const d=decl(b),{params,end}=formals(b);
  if(params.length!==2||params.some(p=>p.length!==1))return false;
  const [k,v]=params.flat();
  if(d.row.slice(end).join(" ")!=="= indexmap :: IndexMap < "+k+" , "+v+" , FxBuildHasher > ;")return false;
  const map=b.owner.find(["indexmap","IndexMap"]),hash=b.owner.find(["FxBuildHasher"]);
  return !!map&&(map.external==="indexmap::IndexMap"||map.kind==="struct"&&map.name==="IndexMap"&&
      !map.owner.local&&map.owner.id==="indexmap::map")&&
    !!hash&&(hash.external==="rustc_hash::FxBuildHasher"||hash.kind==="struct"&&hash.name==="FxBuildHasher"&&
      !hash.owner.local&&hash.owner.id==="rustc_hash");
}

export function indexAlias(t:Type){
  return !!t.binding&&!t.borrow&&t.args.length===2&&indexMapAlias(t.binding)&&
    indexKey(t.args[0])&&!t.args[1].borrow&&!!t.args[1].binding;
}

export function recordKeys(b:RecordBinding,from:RecordScope){
  if(b.kind!=="struct"||!b.owner.local||b.indexType)throw SyntaxError("expected a supplied record");
  const d=decl(b),g=formals(b),row=d.row;
  if(g.params.length||row[g.end]!=="{"||d.attrs.some(a=>a[0]==="non_exhaustive"))
    throw SyntaxError("unsupported record initializer "+b.name);
  const fields=recordFields(row.slice(g.end+1,-1));
  for(const [,f] of fields)if(!from.accessible(b.owner,f.vis)||f.initial)
    throw SyntaxError("private or defaulted field in "+b.name);
  return new Set(fields.keys());
}

// A field read from a borrowed record may move only a Copy value.
// A method on a non-Copy field can still access it via a shared receiver.
export function byValue(t:Type){
  return t.borrow==="shared"||!!t.binding?.indexType||copied(t);
}

export function iterType(row:Row){
  return row.some((t,i)=>t==="for"||t==="."&&["iter","map","collect"].includes(row[i+1]));
}
