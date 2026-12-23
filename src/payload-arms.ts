// A constant branch has no effects, while an expression using a payload
// must run only after its own pattern has matched.
import {parts,type Row} from "./item-syntax";
import type {RecordBinding,RecordIndex} from "./record-index";
import {memberName,pathAt,typeName} from "./record-fields";
import {matchRows} from "./record-repetitions";
import {units} from "./unit-methods";
import {copied} from "./receiver-enum";
import {id} from "./receiver-inputs";
import {inputType,parameters,sameBinding} from "./input-shapes";
import {lookupOperation} from "./input-operations";
import {InputContracts} from "./input-contracts";
import {MethodSyntax} from "./method-syntax";
import {indent} from "./record-code";
import {metadataAttribute} from "./item-attributes";
import type {PayloadCase} from "./payload-inputs";

type Slot={local:string;index:number;type:Row};
export function tupleBinding(v:PayloadCase,row:Row):Slot|undefined{
  // Rust allows an empty struct pattern with a rest, even on unit and tuple variants.
  if(row.join("")==="{..}")return;
  if(!v.tuple){
    if(v.fields||row.length!==0)
      throw SyntaxError("incorrect enum pattern "+v.name);
    return;
  }
  const c=new MethodSyntax(row),args=parts(c.group("("));
  c.done();
  const rest=args.findIndex(arg=>arg.length===1&&arg[0]==="..");
  if(rest<0?args.length!==v.tuple.length:args.length>v.tuple.length+1)
    throw SyntaxError("incorrect pattern arity "+v.name);
  let slot:Slot|undefined;
  for(const [i,arg] of args.entries()){
    if(arg.length!==1)throw SyntaxError("unsupported tuple pattern");
    if(i===rest||arg[0]==="_")continue;
    const local=typeName(arg[0]);
    if(slot||local==="self"||local==="Object")throw SyntaxError("unsupported payload binding "+local);
    const index=rest>=0&&i>rest?v.tuple.length-args.length+i:i;
    slot={local,index,type:v.tuple[index]};
  }
  return slot;
}

export class PayloadArms{
  readonly observed=new Set<string>();
  readonly enums=new Map<string,string>();
  readonly receivers=new Map<number,number>();
  readonly contracts:InputContracts;
  constructor(readonly ctx:RecordIndex,readonly root:RecordBinding){
    this.contracts=new InputContracts(ctx);
  }
  private inner(slot:Slot,b:RecordBinding,expr:Row){
    const cases=matchRows(expr,3),scope=this.ctx.scope;
    if(expr[1]!=="*"||expr[2]!==slot.local||!cases||slot.local===b.name)
      throw SyntaxError("unsupported nested match");
    const left=units(b,true),lines:string[]=[];
    let spec:string|undefined;
    for(const {pattern,expr:value} of cases){
      for(let i=0;i<pattern.length;){
        const {path,end}=pathAt(pattern,i),prefix=path.slice(0,-1);
        const variant=scope.variant(path),name=memberName(path.at(-1)!);
        if(path.length<2||!sameBinding(scope.find(prefix),b)||variant?.owner!==b.owner||
           variant.name!==b.name||variant.variant!==name||!left.delete(name))
          throw SyntaxError("unknown or overlapping nested pattern "+path.join("::"));
        spec??=this.ctx.typeImport(scope,prefix);
        lines.push("case "+typeName(b.name)+"."+name+":");
        if(end===pattern.length)break;
        if(pattern[end]!=="|"||end+1===pattern.length)throw SyntaxError("unsupported pattern alternative");
        i=end+1;
      }
      if(value.length!==1||!["true","false"].includes(value[0]))throw SyntaxError("expected a boolean arm");
      lines.push("    return "+value[0]+";");
    }
    if(left.size||!spec?.startsWith("enum:")||this.enums.has(b.name)&&this.enums.get(b.name)!==spec)
      throw SyntaxError("incomplete or unresolved nested match");
    this.enums.set(b.name,spec);
    return "switch ("+slot.local+") {\n"+indent(lines.join("\n"))+"\n}";
  }
  private option(slot:Slot,expr:Row){
    const c=new MethodSyntax(expr);
    c.need(slot.local,".");
    const name=memberName(c.take());
    c.need("(",")",".");
    const test=c.take();
    c.need("(",")");
    c.done();
    const vars=parameters([]),receiver=inputType(this.root.owner,slot.type,vars);
    const b=receiver.binding;
    if(!b||receiver.borrow||!["is_some","is_none"].includes(test))
      throw SyntaxError("unsupported payload operation "+name);
    const op=lookupOperation(this.ctx.scope,receiver,name,vars,[],this.contracts.view);
    if(op.fn.decl.attrs.some(a=>!metadataAttribute(a))||op.fn.generics.length||op.fn.predicates.length||
       op.fn.receiver!=="shared"&&!(op.fn.receiver==="value"&&copied(b))||
       op.result.binding||op.result.borrow||op.result.name!=="Option"||op.result.args.length!==1||
       op.result.args[0].name==="Option")
      throw SyntaxError("unsupported optional result "+name);
    this.contracts.operation(op);
    this.observed.add(id(b));
    return "return "+slot.local+"."+name+"() "+(test==="is_some"?"!==":"===")+" null;";
  }
  branch(v:PayloadCase,slot:Slot,expr:Row){
    const source=this.root.owner;
    const actual=source.find(slot.type);
    if(!actual||slot.type.length!==1||actual.kind!=="enum"&&actual.kind!=="struct")
      throw SyntaxError("unverified payload "+slot.type.join(" "));
    const nested=expr[0]==="match",field=nested?"self.v"+slot.index:"self.input";
    if(!nested){
      if(this.receivers.has(v.tag)&&this.receivers.get(v.tag)!==slot.index)
        throw SyntaxError("conflicting receivers for "+v.name);
      this.receivers.set(v.tag,slot.index);
    }
    const code=nested?this.inner(slot,actual,expr):this.option(slot,expr);
    return "case "+v.tag+": { // "+v.name+"\n    const "+slot.local+" = "+field+";\n"+indent(code)+"\n}";
  }
}
