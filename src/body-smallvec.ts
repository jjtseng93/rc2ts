// SmallVec's argument is the *array*, not its element. Only select the
// array-backed host sequence if this package enables its blanket Array impl.
import {groupEnd,identifierToken} from "./rust-tokens";
import {bodyDeclaration,type ImplItem} from "./body-declarations";
import type {RecordScope,Declaration} from "./record-index";
import type {Term} from "./body-values";
import type {Row} from "./item-syntax";

export function arrayBacking(owner:RecordScope,t:Row){
  const b=owner.find(["Array"]);
  if(!b||b.kind!=="trait"||b.owner!==owner)return false;
  let traits=0,impls=0;
  for(let i=0;i<t.length;){
    if(["{","[","("].includes(t[i])){i=groupEnd(t,i);continue;}
    if(t[i]==="pub"&&t[i+1]==="unsafe"&&t[i+2]==="trait"&&t[i+3]==="Array"&&t[i+4]==="{"){
      const end=groupEnd(t,i+4);
      if(t.slice(i+5,end-1).join(" ")==="type Item ; fn size ( ) -> usize ;")traits++;
      i=end;continue;
    }
    if(t[i]==="unsafe"&&t[i+1]==="impl"&&t[i+2]==="<"&&t[i+10]==="Array"&&t[i+17]==="{"){
      const type=t[i+3],count=t[i+6],end=groupEnd(t,i+17);
      const head=t.slice(i+3,i+17).join(" ");
      const body=t.slice(i+18,end-1).join(" ").replace("# [ inline ] fn ","fn ");
      if(type!==count&&identifierToken(type)&&identifierToken(count)&&
        head===type+" , const "+count+" : usize > Array for [ "+type+" ; "+count+" ]"&&
        body==="type Item = "+type+" ; fn size ( ) -> usize { "+count+" }")impls++;
      i=end;continue;
    }
    i++;
  }
  return traits===1&&impls===1;
}

export function storageType(t:Term,spelling:(t:Term)=>string){
  return "["+spelling(t.args[0])+", "+t.length+"]";
}

function iteratorImpl(rows:readonly Declaration[],trait:string,receiver:string,array:boolean,borrow?:Term["borrow"]){
  let match:ImplItem|undefined;
  for(const d of rows){
    const head=d.row.slice(d.start,d.row.indexOf("{",d.start));
    if(!head.includes(trait)||!head.includes(receiver))continue;
    const item=bodyDeclaration(d,{signaturesOnly:true});
    if(item.kind!=="impl"||item.trait?.row.join("")!==trait||item.negative||item.modifiers.length||
      item.predicates.length||item.params.length!==(borrow?2:1))continue;
    const type=item.params.at(-1)!,life=item.params[0];
    if(type.kind!=="type"||type.row.join("")!==type.name+(array?":Array":"")||
      borrow&&(life.kind!=="lifetime"||life.row.join("")!=="'"+life.name))continue;
    const ref=borrow?"&'"+life.name+(borrow==="mut"?"mut":""):"";
    if(item.self.row.join("")!==ref+receiver+"<"+type.name+">")continue;
    if(match)return;
    match=item;
  }
  return match;
}
function associated(impl:ImplItem,name:string,expected:string){
  const rows=impl.items.filter(i=>i.kind==="type"&&i.name===name);
  const a=rows[0];
  return rows.length===1&&a.kind==="type"&&!a.bounds.length&&!a.params.length&&!a.predicates.length&&
    a.target?.row.join("")===expected;
}
function iteratorFn(impl:ImplItem,name:string,receiver:"owned"|"mut",out:string){
  const methods=impl.items.filter(i=>i.kind==="fn"&&i.name===name),fn=methods[0];
  return methods.length===1&&fn.kind==="fn"&&!fn.vis&&!fn.modifiers.length&&!fn.params.length&&
    !fn.args.length&&!fn.variadic&&!fn.predicates.length&&fn.receiver?.kind===receiver&&
    !fn.receiver.type&&!fn.receiver.lifetime&&fn.result?.row.join("")===out&&fn.row.at(-1)==="}";
}
// IntoIterator for each receiver is a distinct contract. A borrowed vector
// selects a standard slice cursor. An owned cursor must prove the capabilities
// that the generated Iter exposes, including double-ended and exact size.
export function arrayIteration(owner:RecordScope,rows:readonly Declaration[],kind:"SmallVec"|"ThinVec",borrow?:Term["borrow"]){
  if(owner.libraryItem?.("IntoIterator")!=="core::iter::traits::collect::IntoIterator")return false;
  const array=kind==="SmallVec",hit=iteratorImpl(rows,"IntoIterator",kind,array,borrow);
  if(!hit)return false;
  const item=hit.params.at(-1)!.name,element=item+(array?"::Item":"");
  const cursorType=(ty:string)=>associated(hit,"IntoIter",ty)&&
    (iteratorFn(hit,"into_iter","owned","Self::IntoIter")||iteratorFn(hit,"into_iter","owned",ty));
  if(borrow){
    const lifetime="'"+hit.params[0].name,mut=borrow==="mut";
    const id=mut?"IterMut":"Iter",iter=owner.find(["slice",id]);
    return iter?.name===id&&iter.kind==="struct"&&iter.external==="core::slice::iter::"+id&&
      associated(hit,"Item","&"+lifetime+(mut?"mut":"")+element)&&
      cursorType("slice::"+id+"<"+lifetime+","+element+">");
  }
  const local=owner.find(["IntoIter"]);
  if(local?.kind!=="struct"||local.owner!==owner||local.name!=="IntoIter"||
    !associated(hit,"Item",element)||!cursorType("IntoIter<"+item+">"))return false;
  for(const [trait,module,method] of [["Iterator","iterator","next"],["DoubleEndedIterator","double_ended","next_back"],
      ["ExactSizeIterator","exact_size",""]]){
    if(owner.libraryItem?.(trait)!=="core::iter::traits::"+module+"::"+trait)return false;
    const cursor=iteratorImpl(rows,trait,"IntoIter",array);
    if(!cursor)return false;
    const ty=cursor.params[0].name+(array?"::Item":"");
    if(trait==="Iterator"&&!associated(cursor,"Item",ty)||
       method&&!iteratorFn(cursor,method,"mut","Option<"+ty+">"))return false;
  }
  return true;
}

// A literal is a list of expressions evaluated once, from left to right.
// In the selected package both storage branches push that same list.
// Keep the repetition form out of this path: it additionally requires Clone.
type Macro=NonNullable<ReturnType<RecordScope["macro"]>>;
// The leading @UNIT rule discards its token tree. Capacity must be computed
// without evaluating any element before the push sequence.
export function thinLiteral(m:Macro){
  if(m.attribute||m.rules.length!==5)return false;
  const [unit,repeat,zero,list,comma]=m.rules;
  if(unit.pattern.join(" ")!=="@ UNIT $ ( $ t : tt ) *"||unit.expansion.join(" ")!=="( )"||
    repeat.pattern.join(" ")!=="$ elem : expr ; $ n : expr"||zero.pattern.length||
    zero.expansion.join(" ")!=="$ crate :: ThinVec :: new ( )"||
    list.pattern.join(" ")!=="$ ( $ x : expr ) , *"||comma.pattern.join(" ")!=="$ ( $ x : expr , ) *"||
    comma.expansion.join(" ")!=="$ crate :: thin_vec ! [ $ ( $ x ) , * ]")return false;
  const body=list.expansion,len=body[2],out=body[body.indexOf("mut")+1];
  return identifierToken(len)&&identifierToken(out)&&len!==out&&body.join(" ")===
    "{ let "+len+" = [ $ ( $ crate :: thin_vec ! ( @ UNIT $ x ) ) , * ] . len ( ) ; "+
    "let mut "+out+" = $ crate :: ThinVec :: with_capacity ( "+len+" ) ; "+
    "$ ( "+out+" . push ( $ x ) ; ) * "+out+" }";
}
export function arrayLiteral(m:Macro,empty:boolean){
  const [one,zero,repeat,list]=m.rules;
  if(m.attribute||m.rules.length!==4||one.pattern.join(" ")!=="@ one $ x : expr"||
    one.expansion.join("")!=="1usize"||zero.pattern.length||
    zero.expansion.join(" ")!=="$ crate :: SmallVec :: new ( )")return false;
  if(empty)return true;
  const vec=m.owner.macro(["alloc","vec"]);
  if(vec?.name!=="vec"||vec.attribute||vec.owner.local||vec.owner.registry||
    !["alloc","alloc::macros"].includes(vec.owner.id))return false;
  if(repeat.pattern.join(" ")!=="$ elem : expr ; $ n : expr"||
    list.pattern.join(" ")!=="$ ( $ x : expr ) , + $ ( , ) ?")return false;
  const body=list.expansion,count=body[2],out=body[body.indexOf("mut")+1];
  return identifierToken(count)&&identifierToken(out)&&count!==out&&body.join(" ")===
    "{ let "+count+" = 0usize $ ( + $ crate :: smallvec ! ( @ one $ x ) ) + ; "+
    "let mut "+out+" = $ crate :: SmallVec :: new ( ) ; if "+count+" < = "+out+" . inline_size ( ) "+
    "{ $ ( "+out+" . push ( $ x ) ; ) * "+out+" } else "+
    "{ $ crate :: SmallVec :: from_vec ( $ crate :: alloc :: vec ! [ $ ( $ x , ) + ] ) } }";
}
