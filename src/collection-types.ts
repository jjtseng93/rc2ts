// Storage adapters are chosen from Rust identities and layout. An arbitrary
// wrapper with a custom iteration order cannot be treated as a JS array.
import {parametersAt,type Row} from "./item-syntax";
import {ProjectionImports} from "./projection-imports";
import {type RecordBinding,type RecordScope,type RecordIndex} from "./record-index";
import {pathAt,recordFields,typeName} from "./record-fields";
import {formals,members,method,region,scalar,types} from "./receiver-types";
import {implementations} from "./receiver-inputs";
import {groupEnd} from "./rust";

export const collections="@rc2ts/collections";
const same=(left:Row,right:Row)=>left.length===right.length&&left.every((v,i)=>v===right[i]);

function inherent(b:RecordBinding,name:string,trait?:RegExp){
  const found=[];
  for(const impl of implementations(b)){
    if(trait?!impl.trait.length||!trait.test(b.owner.find(impl.trait)?.external??""):impl.trait.length)continue;
    for(const d of members(impl.row,impl.open)){
      const i=d.start+Number(d.row[d.start]==="const");
      if(d.row[i]==="fn"&&d.row[i+1]===name)found.push(method(d));
    }
  }
  if(found.length>1)throw SyntaxError("ambiguous storage operation "+name);
  return found[0];
}

// Follow the mutable dereference and slice conversion. In particular,
// IntoIterator can call an inherent iter_mut that changes the order.
function mutableSlice(b:RecordBinding,array:string,k:string,v:string){
  if(inherent(b,"iter_mut"))return false;
  const deref=inherent(b,"deref_mut",/^(?:core|std)::ops::(?:deref::)?DerefMut$/);
  if(!deref?.body||deref.receiver!=="mut"||deref.params.length||
     !same(deref.body,["self",".",deref.body[2],"(",")"]))return false;
  const view=inherent(b,deref.body[2]);
  if(!view?.body||view.receiver!=="mut"||view.params.length||
     !same(view.body,[view.body[0],"::",view.body[2],"(","&","mut","self",".",array,")"])||
     !same(view.result,["&","mut",view.body[0],"<",k,",",v,">"]))return false;
  const slice=b.owner.find([view.body[0]]);
  if(slice?.kind!=="struct"||!slice.owner.local)return false;
  const d=slice.owner.source().items.get(slice.name);
  if(!d?.attrs.some(a=>a.join("")==="repr(transparent)"))return false;
  const g=formals(slice);
  if(g.params.length!==2||g.params[1].length!==1)return false;
  const element=g.params[1][0];
  const fields=recordFields(d.row.slice(g.end+1,-1)),iter=inherent(slice,"iter_mut");
  if(!iter?.body||iter.receiver!=="mut"||iter.params.length||
     !same(iter.body,["self",".",iter.body[2],".","iter_mut","(",")"])||
     !same(fields.get(iter.body[2])?.type??[],["[",element,"]"]))return false;
  const raw=inherent(slice,view.body[2]);
  if(!raw?.body||raw.receiver||raw.params.length!==1||!same(raw.params[0].type,["&","mut","[",element,"]"])||
     !same(raw.result,["&","mut","Self"]))return false;
  const tmp=raw.body[1];
  return same(raw.body,["let",tmp,":","*","mut","[",element,"]","=",raw.params[0].name,";",
    "unsafe","{","&","mut","*","(",tmp,"as","*","mut","Self",")","}"]);
}

// Check the transparent wrapper and the actual IntoIterator implementation
// on a mutable borrow. The returned iterator must visit the original slice.
export function indexedVector(b:RecordBinding){
  if(b.kind!=="struct"||!b.owner.local||b.indexType)return false;
  const d=b.owner.source().items.get(b.name);
  if(!d||d.vis!=="pub"||!d.attrs.some(a=>a.join("")==="repr(transparent)"))return false;
  const g=formals(b);
  if(g.params.length!==2||g.params[0].length!==3||g.params[0][1]!==":"||g.params[1].length!==1||
     d.row[g.end]!=="{"||!b.owner.prelude("Vec")||!b.owner.prelude("IntoIterator"))return false;
  const [[k],[v]]=g.params;
  const [vec,marker,...rest]=recordFields(d.row.slice(g.end+1,-1)).values();
  if(!vec||!marker||rest.length||vec.vis!=="pub"||vec.initial||marker.initial||
     !same(vec.type,["Vec","<",v,">"])||!same(marker.type.slice(1),["<","fn","(","&",k,")",">"])||
     !/^(?:std|core)::marker::PhantomData$/.test(b.owner.find([marker.type[0]])?.external??""))return false;
  for(const {row,start} of b.owner.source().implementations){
    const gen=parametersAt(row,start+1);
    if(gen.params.length!==3||gen.params[0][0]!=="'"||gen.params[0].length!==2||
       !same(gen.params[1],g.params[0])||!same(gen.params[2],g.params[1]))continue;
    const life=gen.params[0],open=row.indexOf("{",gen.end);
    if(!same(row.slice(gen.end,open),["IntoIterator","for","&",...life,"mut",b.name,"<",k,",",v,">"]))continue;
    const [elem,iter,body,...others]=members(row,open);
    if(!elem||!iter||!body||others.length||
       !same(elem.row,["type","Item","=","&",...life,"mut",v,";"])||
       !same(iter.row.slice(0,3),["type","IntoIter","="]))return false;
    const fn=method(body);
    if(fn?.name!=="into_iter"||fn.params.length||fn.receiver!=="value"||!fn.body||
       !same(fn.body,["self",".","iter_mut","(",")"])||!same(fn.result,iter.row.slice(3,-1)))return false;
    const {path,end}=pathAt(fn.result);
    const target=b.owner.find(path);
    if(!same(fn.result.slice(end),["<",...life,",",v,">"]))return false;
    return /^(?:std|core)::slice::(?:iter::)?IterMut$/.test(target?.external??"")&&mutableSlice(b,vec.name,k,v);
  }
  return false;
}

export function storageKind(b:RecordBinding) {
  const id=b.external??(!b.owner.local?b.owner.id+"::"+b.name:"");
  if(/^(?:std::sync::Arc|alloc::(?:sync|rcs::arc)::Arc)$/.test(id))return "Arc";
  if(/^std::sync::(?:once_lock::)?OnceLock$/.test(id))return "OnceLock";
  if(id==="smallvec::SmallVec")return "SmallVec";
  if(id==="thin_vec::ThinVec")return "ThinVec";
  if(indexedVector(b))return "IndexVec";
}

export type ElementType={
  name:string;text:string;args:ElementType[];binding?:RecordBinding;storage?:string;borrow?:"shared"|"mut";
};
const leaf=(text:string):ElementType=>({name:text,text,args:[]});

export class CollectionTypes{
  imports:ProjectionImports;
  nearby=new Map<RecordScope,string>();
  provide?:(binding:RecordBinding,local:string)=>string|undefined;
  internal=new Map<string,RecordBinding>();
  constructor(readonly ctx:RecordIndex,readonly scope:RecordScope){
    this.imports=new ProjectionImports(ctx,scope);
  }
  host=(name:string)=>this.imports.add(name,collections);
  read(row:Row,vars:ReadonlySet<string>):ElementType{
    const first=row[0];
    if(first==="&"){
      let i=1;
      if(row[i]==="'"){this.read(row.slice(i,i+2),vars);i+=2;}
      const mut=row[i]==="mut",type=this.read(row.slice(i+Number(mut)),vars);
      if(type.borrow)throw SyntaxError("nested collection reference");
      return {...type,borrow:mut?"mut":"shared"};
    }
    if(row.length===2&&first==="'"){
      if(row[1]==="_")return leaf("unknown");
      const name=region(row);
      if(vars.has(name))return leaf(name);
      throw SyntaxError("unbound lifetime "+name);
    }
    if(row.length===1&&vars.has(first))return leaf(first);
    if(row.length===1&&scalar(first)&&this.scope.primitive(first))return leaf(this.host(first));
    if(first==="["&&groupEnd(row,0)===row.length){
      const fixed=row.at(-3)===";";
      const item=this.read(row.slice(1,fixed?-3:-1),vars);
      if(fixed&&!/^[0-9]+$/.test(row.at(-2)!))throw SyntaxError("unsupported inline capacity");
      return {name:fixed?"array":"slice",args:[item],text:fixed?"["+item.text+", "+row.at(-2)+"]":item.text+"[]"};
    }
    const {path,end}=pathAt(row),g=parametersAt(row,end);
    if(!path.length||path.length!==1||g.end!==row.length||vars.has(first))
      throw SyntaxError("unsupported collection type "+row.join(" "));
    const name=typeName(first);
    const args=g.params.map(t=>this.read(t,vars));
    if(args.some(t=>t.borrow||t.name==="slice"))throw SyntaxError("unsupported nested collection argument");
    if(["Vec","Option"].includes(name)&&this.scope.prelude(name)){
      if(args.length!==1)throw SyntaxError("missing collection argument");
      return {name,args,text:this.host(name)+types(args.map(a=>a.text)),storage:name};
    }
    const b=this.scope.find(path);
    if(!b)throw SyntaxError("unresolved collection type "+name);
    const storage=storageKind(b);
    let local:string;
    if(storage){
      if(args.length!==(storage==="IndexVec"?2:1)||storage==="SmallVec"&&args[0].name!=="array")
        throw SyntaxError("invalid collection arguments for "+name);
      local=this.imports.path(path,b,{spec:collections,name:storage});
    }else{
      if(!b.owner.local||!["struct","enum","type"].includes(b.kind))throw SyntaxError("invalid type "+name);
      const params=b.indexType?[]:formals(b).params;
      if(params.length!==args.length||params.some((r,i)=>(r[0]==="'")!==(g.params[i][0]==="'")))
        throw SyntaxError("type parameter mismatch for "+name);
      const source=this.provide?.(b,name);
      if(source){
        local=this.imports.path(path,b,{spec:source});
      }else if(b.owner===this.scope&&name===b.name){
        this.internal.set(name,b);
        local=name;
      }else{
        const spec=this.nearby.get(b.owner);
        local=this.imports.path(path,b,spec?{spec}:undefined);
      }
    }
    return {name,binding:b,storage,text:local+types(args.map(a=>a.text)),args};
  }
}
// Check the shared Deref path independently. A mutable view need not use
// the same field or even the same slice as the read-only accessor.
export function sharedVectorView(vector:RecordBinding,slice:RecordBinding){
  if(!indexedVector(vector)||slice.kind!=="struct"||!slice.owner.local||slice.indexType)return false;
  const g=formals(vector),[[k],[v]]=g.params;
  const array=recordFields(vector.owner.source().items.get(vector.name)!.row.slice(g.end+1,-1)).keys().next().value!;
  const derefs=[...implementations(vector)].filter(i=>i.trait.length&&
    /^(?:core|std)::ops::(?:deref::)?Deref$/.test(vector.owner.find(i.trait)?.external??""));
  if(derefs.length!==1)return false;
  const [decl,body,...rest]=members(derefs[0].row,derefs[0].open);
  if(!decl||!body||rest.length||!same(decl.row,["type","Target","=",decl.row[3],"<",k,",",v,">",";"]))return false;
  const target=vector.owner.find([decl.row[3]]);
  if(!target||target.owner!==slice.owner||target.name!==slice.name)return false;
  const d=method(body);
  if(d?.receiver!=="shared"||d.params.length||!d.body||!same(d.result,["&","Self","::","Target"])||
     !same(d.body,["self",".",d.body[2],"(",")"]))return false;
  const view=inherent(vector,d.body[2]);
  if(view?.receiver!=="shared"||view.params.length||!view.body||
     !same(view.result,["&",decl.row[3],"<",k,",",v,">"])||
     !same(view.body,[decl.row[3],"::",view.body[2],"(","&","self",".",array,")"]))return false;
  const raw=inherent(slice,view.body[2]),s=formals(slice),item=slice.owner.source().items.get(slice.name);
  if(s.params.length!==2||!item?.attrs.some(a=>a.join("")==="repr(transparent)")||s.params[1].length!==1)return false;
  const element=s.params[1][0];
  if(!raw?.body||raw.receiver||raw.params.length!==1||!same(raw.params[0].type,["&","[",element,"]"])||
     !same(raw.result,["&","Self"]))return false;
  const ptr=raw.body[1];
  return same(raw.body,["let",ptr,":","*","const","[",element,"]","=",raw.params[0].name,";",
    "unsafe","{","&","*","(",ptr,"as","*","const","Self",")","}"]);
}
