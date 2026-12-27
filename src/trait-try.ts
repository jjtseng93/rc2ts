// Option try blocks exit on the first missing input. Keep shadowed
// bindings scoped to the block so the failure arm can read the originals.
import {scope,bind,exit,type Context} from "./trait-control";
import {groupEnd} from "./rust";
import {parts,outside,type Row} from "./item-syntax";
import {typeName} from "./record-fields";
import {indent} from "./record-code";
import {equal,members,method,ty,type Type} from "./receiver-types";
import {copied} from "./input-traits";

function needs(x:unknown,why:string):asserts x{
  if(!x)throw SyntaxError("option block: "+why);
}
function pair(r:Row,open:string){
  needs(r[0]===open&&groupEnd(r,0)===r.length,"expected pattern");
  const p=parts(r.slice(1,-1));
  needs(p.length===2&&p.every(a=>a.length===1&&a[0]!=="_")&&p[0][0]!==p[1][0],"pair bindings");
  return p.map(a=>typeName(a[0]));
}

// The intermediate ? may only skip a subsequent method call. Restrict
// these chains to shared inputs so evaluation order is unchanged.
function chain(ctx:Context,r:Row){
  const split=outside(r,"?");
  if(split===r.length)return ctx.value(r);
  const x=ctx.value(r.slice(0,split)),t=x.type;
  needs(t.name==="Option"&&!t.binding&&!t.borrow&&t.args[0]?.binding&&t.args[0].borrow==="shared"&&
    r[split+1]==="."&&r[split+3]==="("&&groupEnd(r,split+3)===r.length,"optional receiver");
  return scope(ctx,()=>{
    bind(ctx,"$recv",t.args[0],x.text+"?");
    return ctx.value(["$recv",...r.slice(split+1)]);
  });
}

function compare(ctx:Context,r:Row){
  const at=outside(r,"!=");
  needs(at<r.length,"equality guard");
  const left=ctx.value(r.slice(0,at)),right=ctx.value(r.slice(at+1)),t=left.type,b=t.binding;
  needs(b&&!t.borrow&&!t.args.length&&equal(t,right.type)&&copied(t),"comparable inputs");
  // PartialEq can ignore parts of the record. Always call that operation
  // on the supplied value. JS object identity is not Rust equality.
  const matches=b.owner.source().implementations.filter(({row,start})=>
    row.slice(start,start+5).join(" ")==="impl PartialEq for "+b.name+" {"&&b.owner.prelude("PartialEq"));
  needs(matches.length===1,"PartialEq");
  const d=matches[0],ops=[...members(d.row,d.start+4)];
  const fn=ops.length===1&&method(ops[0]);
  needs(fn&&fn.name==="eq"&&fn.receiver==="shared"&&fn.params.length===1&&fn.params[0].type.join("")==="&Self"&&
    fn.result.join("")==="bool"&&fn.body&&b.owner.primitive("bool"),"PartialEq::eq");
  const spec=ctx.v.ctx.typeImport(b.owner,[b.name]);
  ctx.v.inputs.requirements(b,["eq(rhs: import("+JSON.stringify(spec)+")."+b.name+"): boolean;"]);
  return "!"+left.text+".eq("+right.text+")";
}

export function tryPair(ctx:Context,r:Row,lines:Row){
  const name=typeName(r[0]);
  needs(!ctx.locals.has(name)&&r[3]==="{"&&groupEnd(r,3)===r.length,"try expression");
  const block=r.slice(4,-1),guards:Row[]=[];
  const result=scope(ctx,()=>{
    let i=0;
    while(block[i]==="let"){
      const stop=outside(block,";",i+1),eq=outside(block,"=",i+1),lhs=block.slice(i+1,eq);
      needs(stop<block.length&&eq<stop&&block[stop-1]==="?","optional initializer");
      const raw=block.slice(eq+1,stop-1);
      i=stop+1;
      if(lhs[0]==="["){
        const names=pair(lhs,"[");
        needs(raw.slice(-4).join("")===".as_array()","array conversion");
        const x=chain(ctx,raw.slice(0,-4)),t=x.type;
        needs(!t.binding&&t.name==="[]"&&t.borrow==="shared"&&t.args[0]?.binding&&!t.args[0].borrow,"borrowed array");
        const item:Type={...t.args[0],borrow:"shared"},temp="$"+name+guards.length;
        for(const id of names){
          needs(!ctx.locals.has(id),"array shadowing");
          bind(ctx,id,item,"$"+id);
        }
        guards.push(["let "+temp+" = "+x.text+";",temp+"?.length === "+names.length,
          "let ["+names.map(n=>"$"+n).join(", ")+"] = "+temp+";"]);
      }else{
        const id=typeName(lhs[0]),x=chain(ctx,raw),t=x.type;
        needs(lhs.length===1&&(!ctx.locals.has(id)||ctx.aliases.get(id)==="$"+id)&&
          t.name==="Option"&&!t.binding&&!t.borrow&&t.args[0]?.binding&&!t.args[0].borrow,"optional binding");
        ctx.aliases.delete(id);ctx.locals.delete(id);
        bind(ctx,id,t.args[0]);
        guards.push(["let "+id+" = "+x.text+";",id+" != null"]);
      }
    }
    const tail=block.slice(i),end=groupEnd(tail,0);
    needs(tail[0]==="("&&tail.slice(end,end+3).join("")===".then_some("&&
      groupEnd(tail,end+2)===tail.length-1&&tail.at(-1)==="?","conditional pair");
    const guard=compare(ctx,tail.slice(1,end-1));
    const names=pair(tail.slice(end+3,-2),"("),values=names.map(id=>ctx.value([id]));
    needs(values.every(x=>x.type.binding&&!x.type.borrow&&copied(x.type)),"Copy pair");
    let code="if ("+guard+") "+name+" = ["+values.map(x=>x.text).join(", ")+"] as const;";
    for(const [init,test,destructure] of guards.reverse())
      code=init+"\nif ("+test+") {\n"+indent((destructure?destructure+"\n":"")+code)+"\n}";
    lines.push("let "+name+";",code);
    return ty("$tryPair",values.map(x=>x.type));
  });
  bind(ctx,name,result);
}

export function unpackTryPair(ctx:Context,r:Row,lines:Row,loop:boolean){
  ctx.builtin("Some");
  const close=groupEnd(r,1),names=pair(r.slice(2,close-1),"(");
  const source=r[close+1],type=ctx.locals.get(source);
  needs(r[close]==="="&&type?.name==="$tryPair"&&r[close+2]==="else"&&r[close+3]==="{"&&
    groupEnd(r,close+3)===r.length,"pair let-else");
  lines.push("if ("+source+" == null) {\n"+exit(r.slice(close+4,-1),ctx,loop)+"\n}",
    "let ["+names.join(", ")+"] = "+source+";");
  names.forEach((n,i)=>bind(ctx,n,type.args[i]));
}
