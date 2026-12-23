// A Rust test uses the same flag wrapper as normal record consumers.
// Verify the actual owner, class export and Rust method before calling it.
import {functionHeader,parts,type Row} from "./item-syntax";
import {MethodSyntax} from "./method-syntax";
import {typeName} from "./record-fields";
import type {RecordBinding,RecordIndex} from "./record-index";
import {shape} from "./record-repetitions";
import {decl,members} from "./receiver-types";
import type {Use} from "./use";

export function setHeader(b:RecordBinding){
  if(!b.flags?.iterable||!b.owner.local||b.kind!=="struct")return;
  const {row,start,vis}=decl(b),h=shape(row.slice(start),"struct @name(@storage);",{name:b.name});
  if(!h||vis!=="pub"||!["u8","u16","u32"].includes(h.storage)||!b.owner.primitive(h.storage))return;
  return "export class "+b.name+" extends FlagSet"+h.storage.slice(1)+"<"+b.name+"> {";
}

type Value={code:string;set:RecordBinding};
type Provider={name:string;module:string;set:RecordBinding};
function same(a:RecordBinding,b:RecordBinding){
  if(a.owner!==b.owner||a.name!==b.name)throw SyntaxError("mismatched flag types");
}
function method(b:RecordBinding,name:string){
  for(const {row,start} of b.owner.source().implementations){
    const open=row.indexOf("{",start);
    if(!shape(row.slice(start,open),"impl @owner",{owner:b.name}))continue;
    for(const entry of members(row,open)){
      const fn=functionHeader(entry.row,entry.start);
      if(!fn||fn.name!==name)continue;
      if(entry.vis==="pub"&&shape(entry.row.slice(entry.start,fn.body),
        "fn @name(self,mut @other:@type)->@type",{type:b.name,name}))return;
    }
  }
  throw SyntaxError("unknown binary set method "+name);
}

export class SetCalls {
  readonly imports=new Map<string,Provider>();
  readonly locals=new Map<string,RecordBinding>();
  constructor(private index:RecordIndex,private uses:Use[],private reserved:Set<string>,private used:Set<Use>){}
  private provider(id:string){
    const cached=this.imports.get(id);
    if(cached)return cached.set;
    const {scope}=this.index,set=scope.find([id]),header=set&&setHeader(set);
    if(!set||!header||this.reserved.has(id)||!this.index.testExport(set.owner,set.name,header))
      throw SyntaxError("unverified test set "+id);
    const use=this.uses.find(u=>{
      if(!u.glob&&u.local!==id)return false;
      const found=scope.find(u.glob?[...u.path,id]:u.path);
      return found?.owner===set.owner&&found.name===set.name;
    });
    if(!use)throw SyntaxError("missing test set import "+id);
    this.used.add(use);
    this.imports.set(id,{name:set.name,module:this.index.relative(set.owner),set});
    return set;
  }
  private operand(c:MethodSyntax):Value{
    const id=typeName(c.take());
    let code=id,set=this.locals.get(id);
    if(!set){
      c.need("::");
      set=this.provider(id);
      const raw=c.take(),key=raw==="default"?raw:typeName(raw);
      code+="."+key;
      if(["empty","all","default"].includes(key)){c.need("(",")");code+="()";}
      else if(!set.flags!.members.has(key))throw SyntaxError("invalid set constant "+key);
    }
    while(c.accept(".")){
      const name=typeName(c.take()),args=parts(c.group("("),true);
      if(args.length!==1)throw SyntaxError("expected one flag argument");
      const arg=this.read(args[0]);
      same(set,arg.set);
      if(!["union","difference"].includes(name))method(set,name);
      code+="."+name+"("+arg.code+")";
    }
    return {set,code};
  }
  read(row:Row):Value{
    const c=new MethodSyntax(row),value=this.operand(c);
    while(c.accept("|")){
      const arg=this.operand(c);
      same(value.set,arg.set);
      value.code+=".union("+arg.code+")";
    }
    c.done();
    return value;
  }
  bind(name:string,row:Row){
    const value=this.read(row);
    if(typeName(name)!==name||this.reserved.has(name)||this.locals.has(name)||this.index.scope.find([name]))
      throw SyntaxError("shadowed test binding "+name);
    this.locals.set(name,value.set);
    return "const "+name+" = "+value.code+";";
  }
  equal(a:Row,b:Row){
    const left=this.read(a),right=this.read(b);
    same(left.set,right.set);
    return "assert_eq("+left.code+".bits(), "+right.code+".bits());";
  }
}
