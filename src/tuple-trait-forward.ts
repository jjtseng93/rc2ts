// Forward an owned tuple slot and a literal to a caller-supplied mutable
// receiver. The receiver stays nominal. Only its verified method signature
// is needed at this use site, including methods emitted by a local macro.
import {type Row} from "./item-syntax";
import {sameBinding} from "./input-shapes";
import {expandImports,importRules} from "./macro-imports";
import {decl,formals,members,method} from "./receiver-types";
import {stringToken} from "./record-code";
import {typeName} from "./record-fields";
import {attributes,type RecordBinding,type RecordScope} from "./record-index";
import {shape} from "./record-repetitions";
import {groupEnd,itemEnd} from "./rust";
import {visibility,type Use} from "./use";

function localRules(scope:RecordScope,name:string,block:Row){
  // The latest preceding definition wins. A later definition cannot
  // supply a macro for an already parsed impl block.
  const {tokens}=scope.source();
  let rules;
  for(let i=0;i<tokens.length;){
    if(tokens[i]==="#"&&tokens[i+1]==="!"){i=groupEnd(tokens,i+2);continue;}
    const start=visibility(tokens,attributes(tokens,i).end).end;
    const end=itemEnd(tokens,start);
    if(end<=i)return;
    if(tokens[start]==="impl"&&tokens.slice(i,end).join(" ")===block.join(" "))return rules;
    if(tokens[start]==="macro_rules"&&tokens[start+1]==="!"&&tokens[start+2]===name&&tokens[start+3]==="{")
      rules=importRules(tokens.slice(start+4,end-1),true);
    i=end;
  }
}
function verifyCall(b:RecordBinding,call:string,element:RecordBinding){
  const scope=b.owner;
  if(!scope.prelude("IntoIterator")||!scope.primitive("str"))return false;
  let found;
  for(const {row,start} of scope.source().implementations){
    const open=row.indexOf("{",start);
    if(!shape(row.slice(start,open),"impl<'@a> @name<'@a>",{name:b.name}))continue;
    for(const d of members(row,open)){
      if(!d.row.includes(call))continue;
      let items=[d];
      if(d.start===0&&d.row[1]==="!"&&d.row[2]==="{"){
        const rules=localRules(scope,d.row[0],row);
        const expanded=rules&&expandImports(rules,d.row.slice(3,-1));
        if(!expanded)return false;
        items=[...members(["{",...expanded,"}"],0)];
      }
      for(const m of items){
        if(m.row[m.start]!=="fn"||m.row[m.start+1]!==call)continue;
        const head=m.row.slice(m.start,m.row.indexOf("{",m.start));
        const names=shape(head,"fn @call(&mut self, @xs:impl IntoIterator<Item=@item>, @s:&str)->&mut Self",{call});
        if(!names||found||m.vis!=="pub"||m.attrs.length||!sameBinding(scope.find([names.item]),element))return false;
        found={items:typeName(names.xs),label:typeName(names.s)};
      }
    }
  }
  return found;
}
function forward(tokens:Row,start:number,scope:RecordScope,fields:Map<string,string>,uses:Use[]){
  const trait=typeName(tokens[start]),name=typeName(tokens[start+2]),end=groupEnd(tokens,start+3);
  const raw=tokens.slice(start+3,end),comments=raw.filter(t=>t.startsWith("//"));
  const [d,other]=members(raw.filter(t=>!t.startsWith("//")),0);
  const m=d&&method(d);
  if(!m?.body||other||d.vis||d.attrs.length||m.body.length<3)return;
  const sig=shape(d.row.slice(0,d.row.indexOf("{")),"fn @method(self, @arg:&mut @receiver<'_>)");
  if(!sig)return;
  const literal=stringToken(m.body.at(-3)!);
  const call=shape(m.body.slice(0,-3),"@arg.@call(self.0,",{arg:sig.arg});
  if(literal===undefined||!call||m.body.slice(-2).join("")!==");")return;
  const element=/^Vec<([\p{ID_Start}_]\p{ID_Continue}*)>$/u.exec(fields.get("0")??"")?.[1];
  if(!element||fields.size!==1||!scope.prelude("Vec"))return;
  const input=scope.find([element]),receiver=scope.find([sig.receiver]),req=scope.find([trait]);
  if(!input||!receiver||!req||req.kind!=="trait"||receiver.kind!=="struct"||
     !req.owner.local||!receiver.owner.local||req.owner===scope||receiver.owner===scope)return;
  // A same-named derive is a separate macro import. Never consume a
  // public forwarding path, a type from a glob or an unrelated alias.
  const direct=(name:string,b:RecordBinding)=>uses.filter(u=>!u.vis&&!u.extern&&!u.selfImport&&
    !u.glob&&u.local===name&&sameBinding(scope.find(u.path),b)).length===1;
  if(!direct(trait,req)||!direct(element,input)||!direct(sig.receiver,receiver))return;
  const params=formals(receiver).params;
  if(params.length!==1||params[0].length!==2||params[0][0]!=="'")return;
  const t=decl(req),open=t.start+2;
  if(t.row[open]!=="{")return;
  const [f,rest]=members(t.row,open);
  const contract=f&&shape(f.row,"fn @method(self, @param:&mut @sink<'_>);",{method:sig.method});
  if(!contract||rest||!sameBinding(req.owner.find([contract.sink]),receiver))return;
  const names=verifyCall(receiver,call.call,input);
  if(!names)return;
  const arg=typeName(sig.arg),sink=typeName(sig.receiver);
  const contractType=sink+" & { "+call.call+"("+names.items+": Vec<"+element+">, "+names.label+": string): "+sink+" }";
  const code=[...comments,"export const impl = {",
    "    "+sig.method+"(self: "+name+", "+arg+": "+contractType+") {",
    "        "+arg+"."+call.call+"(self.v0, "+JSON.stringify(literal)+");","    },","};"].join("\n");
  return {end,sink,code};
}
export function tupleTraitForward(tokens:Row,start:number,scope:RecordScope,fields:Map<string,string>,uses:Use[]){
  try{return forward(tokens,start,scope,fields,uses);}
  catch(error){if(!(error instanceof SyntaxError))throw error;}
}
