// A &mut walk can share read-only visitor methods only where the selected
// overrides observe the same calls, and the underlying place is unchanged.
import {binding} from "./flow-bindings";
import type {Row} from "./item-syntax";
import {requireShape,shape,type Capture} from "./record-repetitions";
import type {RecordBinding} from "./record-index";
import {need} from "./traversal-model";
import {visitorMethods} from "./visitor-trait";
import {expand,type Walk} from "./walk-setup";

type Methods=ReturnType<typeof visitorMethods>;
function normal(row:Row){
  // Compare token sequences, not concatenated text. A dereference around a
  // new mutable borrow is the same reborrow of the original place.
  const words:Row=[];
  for(let i=0;i<row.length;i++){
    if(row[i]==="*"&&row.slice(i+1,i+4).join(" ")==="& mut *"){i+=3;continue;}
    if(row[i]==="&"&&["(",",",":","=","as","in","*"].includes(row[i-1])){if(row[i+1]==="mut")i++;continue;}
    if(row[i]==="mut"&&row[i-1]==="let")continue;
    words.push(row[i]);
  }
  return words.join(" ");
}
function body(m:Methods,name:string){
  const fn=m.items.get(name);
  need(fn?.body,"missing visitor method "+name);
  return expand(fn.body,new Map(m.visible));
}

// The projection loop clones the slice only on a changed index or type.
// Both leaf callbacks must resolve to unchanged empty defaults. These
// checks are specific to the no-write case and must fail for an override.
function stablePlaces(m:Methods,w:Walk,a:Capture){
  const check=(name:string,pattern:string)=>requireShape(body(m,name),pattern,a);
  check(a.local,"self.@superLocal(@idx,@ctx,@loc)");
  check(a.superLocal,"");
  check(a.superPlace,`self.@local(&mut @object.@localField,@ctx,@loc);
    if let Some(@updated)=self.@process(&@object.@projection,@loc){
      @object.@projection=self.@tcx().@intern(&@updated);
    }`);
  check(a.process,`let mut @projection=Cow::Borrowed(@projection);
    for @i in 0..@projection.len(){
      if let Some(&@elem)=@projection.get(@i){
        if let Some(@elem)=self.@element(@elem,@loc){
          let @vec=@projection.to_mut(); @vec[@i]=@elem;
        }
      }
    }
    match @projection { Cow::Borrowed(_)=>None,Cow::Owned(@vec)=>Some(@vec), }`);
  check(a.element,`match @elem{
    @placeElement::Index(@idx)=>{
      let mut @next=@idx;
      self.@local(&mut @next,@context::NonMutatingUse(NonMutatingUseContext::Copy),@loc,);
      if @next==@idx{None}else{Some(@placeElement::Index(@next))}
    }
    @placeElement::Field(@field,@ty)=>{
      let mut @n=@ty;
      self.@visitTy(&mut @n,@tyContext::Location(@loc));
      if @ty!=@n{Some(@placeElement::Field(@field,@n))}else{None}
    }
    @placeElement::OpaqueCast(@ty)=>{
      let mut @n=@ty;
      self.@visitTy(&mut @n,@tyContext::Location(@loc));
      if @ty!=@n{Some(@placeElement::OpaqueCast(@n))}else{None}
    }
    @placeElement::UnwrapUnsafeBinder(@ty)=>{
      let mut @n=@ty;
      self.@visitTy(&mut @n,@tyContext::Location(@loc));
      if @ty!=@n{Some(@placeElement::UnwrapUnsafeBinder(@n))}else{None}
    }
    @placeElement::Deref|@placeElement::PhantomDeref|@placeElement::ConstantIndex{..}|
    @placeElement::Subslice{..}|@placeElement::Downcast(..)|@placeElement::Wrap(_)=>None,
  }`);
  check(a.visitTy,"self.@superTy(@ty);");
  check(a.superTy,"");
  need(w.base.code.has(a.local)&&w.base.code.has(a.visitTy),"unverified place leaf");
}

export function mutablePeer(trait:RecordBinding){
  const m=visitorMethods(trait);
  const t=trait.owner.source().tokens;
  const invocations:Row[]=[];
  for(let i=0;i<t.length-6;i++){
    if(t[i+1]!=="!"||t[i+2]!=="("||t[i+4]!==",")continue;
    if(t[i+5]===")")invocations.push(t.slice(i,i+6));
  }
  const at=t.findIndex((x,i)=>x===trait.name&&t[i-1]==="("&&t[i-2]==="!"&&t[i+1]===","&&t[i+2]==="mut"&&t[i+3]===")");
  const peers=invocations.filter(row=>at>=3&&row[0]===t[at-3]);
  need(peers.length===1,"unpaired visitor expansion");
  return {m,peer:binding(trait.owner,peers[0][3],"trait")};
}

export function compareWalker(m:Methods,w:Walk,used:Iterable<string>,a:Capture){
  const params=m.items.get(a.entry),forward=params?.body&&shape(params.body,"self.@forward(@input);");
  need(forward&&params?.params.length===1&&params.params[0].name===forward.input,"missing mutation entry");
  const via=m.items.get(forward.forward);
  need(via?.body&&via.params.length===1&&via.params[0].name===forward.input,"invalid mutation entry");
  const actual=body(m,forward.forward);
  const normalized:Row=[];
  const routes:Capture[]=[];
  for(let i=0;i<actual.length;i++){
    const seq=shape(actual.slice(i,i+11),"@obj.@field.@borrow().iter_enumerated_mut()");
    if(seq){
      routes.push(seq);
      normalized.push(seq.obj,".",seq.field,".","iter_enumerated","(",")");
      i+=10;
    }else normalized.push(actual[i]==="iter_enumerated_mut"?"iter_enumerated":actual[i]);
  }
  need(routes.length===1&&routes[0].obj===forward.input&&normal(normalized)===normal(w.expanded),"changed body iteration");
  const slots:Capture={local:w.a.local,context:w.a.context,tyContext:w.a.tyContext,placeElement:w.a.placeElement,
    projection:w.a.projection,tcx:a.tcx,superPlace:"super_place"};
  stablePlaces(m,w,slots);
  for(const name of used){
    if(name===w.a.entry||name===w.forward||name===slots.superPlace||
      name==="visit_projection"||name==="super_projection"||name==="visit_projection_elem"||name==="super_projection_elem")continue;
    const old=w.items.get(name),next=m.items.get(name);
    need(old?.body&&next?.body&&normal(old.decl.row)===normal(next.decl.row),"incompatible mutable method "+name);
  }
  return {params,via,actual,route:routes[0],slots};
}
