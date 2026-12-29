import {PlaceElem} from "../output/rustc_mir_transform/src/elaborate_box_derefs.api";
import {Projected} from "./place-prefixes";
import {Derefer,deref_finder} from "../output/rustc_mir_transform/src/deref_separator";
import {Place,WithRetag,type Body,type Block,type TyCtxt} from "../output/rustc_mir_transform/src/deref_separator.api";
import {Statement,SourceInfo,TerminatorKind,LocalDecl,Local} from "../output/rustc_mir_transform/src/patch.inputs";
import type * as m from "../output/rustc_middle/src/mir/mod.mut";
import {Cfg,Data,Blocks} from "./patch-blocks";
import {span,Kind} from "./mir-handles";

type T=unknown;
type Elem=m.PlaceElem<T>;
type Ty=m.Ty<T>;
type Field=Extract<Elem,{kind:"Field"}>["Field"];
const ty=new Kind();
const info=SourceInfo.outermost(span);
function ensure(ok:boolean){if(!ok)throw Error("unexpected deref result");}
export class PlaceInterner{
  readonly lists:(readonly Elem[])[]=[];
  mk_place_elems(elems:readonly Elem[]){
    for(const old of this.lists){
      if(old.length!==elems.length)continue;
      let i=0;
      while(i<elems.length&&old[i]===elems[i])i++;
      if(i===elems.length)return old;
    }
    const list=elems.slice();
    this.lists.push(list);
    return list;
  }
}
type Debug={kind:"AssignRef",AssignRef:[m.Local,Projected]};
type Mention={kind:"PlaceMention",PlaceMention:Projected};
class Stmt extends Statement<T>{
  constructor(public override kind:Mention,public override debuginfos:Debug[]){super(info,kind,debuginfos);}
}
function field(index:number,ty:Kind):Elem{return PlaceElem.Field(index as Field[0],ty.asTy());}
export function run(metadata:boolean){
  const cx=new PlaceInterner(),tcx=cx as PlaceInterner&TyCtxt<T>;
  const deref:Elem=PlaceElem.Deref;
  const a=new Kind(),b=new Kind();
  const chain=cx.mk_place_elems([field(0,a),deref,field(1,b),deref,field(2,ty)]);
  const p=new Projected(chain),debug=new Projected(chain);
  const first=new Projected([deref,chain[0]]),empty=new Projected([]);
  const start=new Stmt({kind:"PlaceMention",PlaceMention:p},[{kind:"AssignRef",AssignRef:[p.local,debug]}]);
  const block:Block<T>=new Data([start,new Stmt({kind:"PlaceMention",PlaceMention:first},[]),
    new Stmt({kind:"PlaceMention",PlaceMention:empty},[])],{source_info:info,kind:TerminatorKind.Return});
  const blocks=new Blocks([block]);
  const body:Body<T>=new Cfg(blocks,[LocalDecl.new(ty,span)]);
  if(metadata)new Derefer<T>().run_pass(tcx,body);
  else deref_finder(tcx,body,false);
  ensure(p.visits===1&&first.visits===0&&empty.visits===0&&debug.visits===0&&debug.projection===chain);
  ensure(block.statements.length===5&&block.statements[2]===start);
  ensure(body.local_decls.length===3&&p.local===Local.new(2));
  ensure(p.projection===cx.mk_place_elems(chain.slice(3)));
  for(let i=0;i<2;i++){
    const temp=body.local_decls[i+1];
    ensure(temp.ty===(i===0?a:b)&&temp.is_deref_temp()===metadata&&temp.source_info.span===span);
    const kind=block.statements[i].kind;
    if(kind.kind!=="Assign")throw Error("no edits");
    const {lhs,rvalue}=kind.Assign;
    ensure(lhs.local===Local.new(i+1)&&lhs.projection.length===0);
    let source:m.Place<T>;
    if(rvalue.kind==="CopyForDeref"){ensure(metadata);source=rvalue.CopyForDeref;}
    else if(rvalue.kind==="Use"&&rvalue.Use[0].tag==="Copy"){
      ensure(!metadata&&rvalue.Use[1]===WithRetag.No);
      source=rvalue.Use[0].payload;
    }else throw Error("wrong variant");
    ensure(source.local===Local.new(i)&&source.projection===cx.mk_place_elems(chain.slice(i?1:0,i?3:1)));
  }
  const orig=Place.from<T>(Local.new(0));
  ensure(orig.project_deeper([],tcx)===orig);
  const prefix=orig.project_deeper(chain.slice(0,1),tcx);
  const rebuilt=prefix.project_deeper(chain.slice(1),tcx);
  ensure(rebuilt.projection===chain);
  return block.statements.length;
}
if(import.meta.main)console.log(run(false),run(true));
