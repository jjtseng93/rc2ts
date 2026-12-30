import {ProgramRuntime} from "./program-args";
import {lowerFileProgram} from "./file-program";
import {Specializer,hasGenericItems} from "./generics";
import {build_scope_drops,record_operands_moved} from "../output/rustc_mir_build/src/builder/scope.partial";
import {ValueScope} from "./mir-scopes";
import {Groups,RecordLayouts,RecordDef,fieldIndex,boundary,split,variantBindings} from "./source-groups";
import {LayoutData,Size} from "./layout";
import {decodeRustString} from "./unescape";

class LocalPlace {
  variant="";
  text?:string;

  isBoundary(n:number){if(this.text===undefined)throw TypeError("expected str");return boundary(this.text,n)>=0;}
  len(){return this.text===undefined?this.fields.size:Number(Buffer.byteLength(this.text));}
  fields=new Map<string,LocalPlace>();
  moved=false;
  copy=true;
  constructor(readonly name:string,readonly type="",readonly mutable=false){}
  recordName(){return this.type;}
  read(){
    if(this.fields.size)throw SyntaxError("expected scalar field of "+this.name);
    return this.text===undefined?this.name:String(JSON.stringify(this.text));
  }
  dereference(referent:LocalPlace|undefined,explicit:boolean,unsafe:boolean,write:boolean):LocalPlace{
    if(this.moved)throw SyntaxError("E0382 use of moved value");
    if(referent){
      if(this.type==="ptr"&&(!explicit||!unsafe))throw SyntaxError("E0133 raw pointer dereference");
      if(write&&!this.mutable)throw SyntaxError("E0594 shared reference");
      if(write&&!explicit)throw SyntaxError("cannot reassign reference");
      return referent;
    }
    if(explicit)throw SyntaxError("E0614 expected pointer");
    return this;
  }
  field(key:string):LocalPlace{
    if(this.moved)throw SyntaxError("E0382 use of moved value");
    const field=this.fields.get(key);
    if(!(field instanceof LocalPlace))throw SyntaxError("E0609 unknown field "+key);
    return field;
  }
}
class Aggregates extends RecordLayouts {
  refs=new Map<LocalPlace,LocalPlace>();
  unsafeDepth=0;
  helpers="";
  locals=new Map<string,LocalPlace>();
  private seq=0;
  private prefix="__place";
  code="";
  constructor(g:Groups,source:string){
    super(g);
    while(source.includes(this.prefix))this.prefix+="_";
  }
  fresh(){return this.prefix+(this.seq++);}
  run(){
    const root=this.g.root;
    const functions:string[][]=[];
    let attrs:string[]=[];
    for(let i=0;i<root.length;){
      const kind=root[i++];
      if(kind===";"||kind==="pub")continue;
      if(kind==="use"&&(root[i]==="std"||root[i]==="core")&&root[i+1]==="::"&&root[i+2]==="mem"&&root[i+3]==="::"&&root[i+5]===";"){
        const name=root[i+4];
        const items=this.g.nodes.get(name)??[name];
        for(const token of items)if(!["size_of","align_of","offset_of",","].includes(token))throw SyntaxError("unsupported mem import");
        i+=6;
        continue;
      }
      if(kind==="#"){attrs.push(root[i++]);continue;}
      let name=root[i++];
      if(kind==="struct"||kind==="enum"){
        if(root[i]==="<"){while(i<root.length&&root[i++]!==">"){}}
        this.declare(name,root[i++],attrs,kind==="enum");
        attrs=[];
      }else if(kind==="impl"){
        if(name==="<"){
          while(i<root.length&&root[i++]!==">"){}
          name=root[i++];
        }
        if(root[i]==="<"){while(i<root.length&&root[i++]!==">"){}}
        const drop=name==="Drop"&&root[i]==="for";
        if(drop){i++;name=root[i++];}
        const def=this.defs.get(name);
        if(!def)throw SyntaxError("unknown impl "+name);
        const methods=this.g.body(root[i++]);
        for(let j=0;j<methods.length;){
          if(methods[j]==="pub")j++;
          if(methods[j++]!=="fn")throw SyntaxError("impl item");
          const method=methods[j++];
          const params=this.g.body(methods[j++]);
          if(params.join("")!==(drop?"&mutself":"&self")||drop!==(method==="drop")||drop&&def.copy)throw SyntaxError("expected &self");
          while(j<methods.length&&!methods[j].startsWith("{"))j++;
          def.methods.set(method,this.g.body(methods[j++]));
        }
      }else if(kind==="fn"){
        const start=i-2;
        while(i<root.length&&!root[i].startsWith("{"))i++;
        if(i===root.length)throw SyntaxError("missing body");
        functions.push(root.slice(start,++i));
      }else throw SyntaxError("unsupported aggregate item "+kind);
    }
    for(const fn of functions){
      this.locals.clear();
      const body=this.g.body(fn.pop()!);
      this.code+=this.expr(fn)+" {\n";
      this.block(body);
      this.code+="}\n";
    }
    return this.helpers+this.code;
  }
  private scope=new ValueScope<LocalPlace>();
  private owners=new Map<LocalPlace,ValueScope<LocalPlace>>();
  private schedule(p:LocalPlace){
    if(!(p instanceof LocalPlace))throw TypeError("local place");
    if(p.copy)return;
    this.scope.schedule(p);
    this.owners.set(p,this.scope);
  }
  private consume(p:LocalPlace){
    if(!(p instanceof LocalPlace))throw TypeError("local place");
    if(p.moved)throw SyntaxError("E0382 use of moved value");
    if(p.copy)return;
    const scope=this.owners.get(p);
    if(scope)record_operands_moved(scope,[p]);
    p.moved=true;
  }
  private transfer(p:LocalPlace,name:string,mut:boolean):LocalPlace{
    if(!(p instanceof LocalPlace))throw TypeError("local place");
    if(p.moved)throw SyntaxError("E0382 use of moved value");
    const q=new LocalPlace(name,p.type,mut);
    q.variant=p.variant;
    q.copy=p.copy;
    q.text=p.text;
    const ref=this.refs.get(p);
    if(ref)this.refs.set(q,ref);
    else if(!p.variant&&!p.fields.size&&p.text===undefined){
      this.code+="let "+(mut?"mut ":"")+name+" = "+p.name+";\n";
    }
    for(const [key,field] of p.fields){
      q.fields.set(key,this.transfer(field,this.fresh(),mut));
    }
    this.consume(p);
    return q;
  }
  private destroy(p:LocalPlace){
    if(!(p instanceof LocalPlace))throw TypeError("local place");
    if(p.moved||p.copy)return;
    const def=this.defs.get(p.type);
    const destructor=def?.methods.get("drop");
    if(destructor){
      const old=this.locals.get("self");
      this.locals.set("self",p);
      this.block(destructor);
      if(old)this.locals.set("self",old);else this.locals.delete("self");
    }
    // A record's own destructor precedes its fields in declaration order.
    if(def){
      const shape=def.variants.get(p.variant)??def;
      for(const key of shape.fields.keys())this.destroy(p.field(key));
    }else for(const field of p.fields.values())this.destroy(field);
  }
  private pattern(pattern:string[],p:LocalPlace){
    if(!(p instanceof LocalPlace))throw TypeError("local place");
    const name=pattern[0];
    if(name==="_"){this.schedule(p);return;}
    const named=pattern[1]?.startsWith("{");
    const group=named?pattern[1]:name;
    if(!this.g.nodes.has(group)){
      if(pattern.length!==1)throw SyntaxError("pattern");
      if(p.text!==undefined)this.code+="let "+name+" = "+p.read()+";\n";
      else if(p.name!==name&&!p.fields.size&&!this.refs.has(p)){
        this.code+="let "+name+" = "+p.name+";\n";
        p=new LocalPlace(name,p.type);
      }
      this.locals.set(name,p);
      this.schedule(p);
      return;
    }
    if(named&&p.type!==name)throw SyntaxError("E0308 pattern type");
    if(this.defs.get(p.type)?.methods.has("drop"))throw SyntaxError("E0509 destructuring Drop");
    const parts=split(this.g.body(group));
    if(parts.length!==p.fields.size)throw SyntaxError("E0527 pattern length");
    let index=0;
    for(const part of parts){
      const field=p.field(named?part[0]:String(index++));
      this.pattern(named&&part[1]===":"?part.slice(2):part,field);
    }
  }
  view(rhs:string[]):LocalPlace{
    const start=rhs[0]==="&"?1:0;
    const base=this.locals.get(rhs[start]);
    if(!(base instanceof LocalPlace)||base.moved)throw SyntaxError("E0382 unavailable slice");
    if(!rhs[start+1])return this.refs.get(base)??base;
    if(rhs.length!==start+2)throw SyntaxError("unexpected slice suffix");
    const range=this.g.body(rhs[start+1]);
    const dots=range.indexOf("..");
    const len=base.len();
    const lo=dots===0?0:Number(range[0]),hi=dots===range.length-1?len:Number(range[dots+1]);
    if(dots<0||dots>1||range.length>dots+2||!Number.isInteger(lo)||!Number.isInteger(hi)||lo<0||lo>hi||hi>len)
      throw RangeError("slice bounds");
    const p=new LocalPlace("",base.text===undefined?"slice":"str");
    if(base.text!==undefined){
      const a=boundary(base.text,lo),b=boundary(base.text,hi);
      if(a<0||b<0)throw RangeError("not a UTF-8 char boundary");
      p.text=base.text.slice(a,b);
    }else{
      for(let i=lo;i<hi;i++)p.fields.set(String(i-lo),base.field(String(i)));
    }
    return p;
  }
  loop(head:string[],body:string[]){
    const sep=head.indexOf("in");
    const name=head[sep-1];
    const view=this.view(head.slice(sep+1));
    if(!(view instanceof LocalPlace))throw TypeError("slice");
    if(view.type!=="slice"&&view.type!=="array")throw TypeError("for requires an array or slice");
    if(view.fields.size===0)return;
    const args:string[]=[],params:string[]=[],arms:string[]=[];
    const pick=this.fresh(),idx=this.fresh();
    const first=view.field("0");
    if(!(first instanceof LocalPlace))throw TypeError("slice element");
    const type=String(first.type||"i32");
    for(const field of view.fields.values()){
      if(!(field instanceof LocalPlace))throw TypeError("slice element");
      if((field.type||"i32")!==type||field.fields.size)throw TypeError("expected homogeneous scalars");
      const n=args.length;
      args.push(field.name);
      params.push("a"+n+":"+type);
      arms.push((n===view.fields.size-1?"_":String(n))+" => a"+n);
    }
    // The synthetic selector is private to this bounded loop. The last
    // arm can only be taken at len-1. No out-of-range user index enters it.
    this.helpers+="fn "+pick+"(index:usize,"+params.join(",")+")->"+type+" { match index { "+arms.join(",")+" } }\n";
    this.code+="let mut "+idx+":usize=0; while "+idx+" < "+args.length+" {\n";
    this.code+="let "+name+" = "+pick+"("+idx+","+args.join(",")+");\n";
    this.code+=idx+" = "+idx+" + 1;\n";
    const saved=this.locals;
    this.locals=new Map<string,LocalPlace>();
    for(const [key,value] of saved)this.locals.set(key,value);
    const element=new LocalPlace(name,type);
    if(head[1]!=="&"&&(head[sep+1]==="&"||view.type==="slice")){
      const ref=new LocalPlace(name,"ref");
      this.refs.set(ref,element);
      this.locals.set(name,ref);
    }else this.locals.set(name,element);
    this.block(body);
    this.locals=saved;
    this.code+="}\n";
  }
  // Scalar replacement for local, non-escaping places. A constructor's
  // expressions execute once, in source order, regardless of memory order.
  bind(name:string,rhs:string[],mut:boolean,annotation:string[]=[]):LocalPlace{
    if(!Array.isArray(annotation))throw TypeError("invalid type annotation");
    const previous=rhs.length===1?this.locals.get(rhs[0]):undefined;
    if(previous instanceof LocalPlace&&(previous.fields.size||this.refs.has(previous)||previous.text!==undefined))
      return this.transfer(previous,name,mut);
    if(rhs[0].startsWith("[")&&rhs.length===1){
      const p=new LocalPlace(name,"array",mut);
      const parts=split(this.g.body(rhs[0]));
      const spec=annotation[0]?split(this.g.body(annotation[0]),";"):[];
      if(spec.length&&Number(spec[1]?.[0])!==parts.length)throw SyntaxError("array length");
      for(const part of parts){
        const field=this.bind(this.fresh(),part,mut,spec[0]);
        if(!(field instanceof LocalPlace))throw TypeError("array element");
        p.fields.set(String(p.fields.size),field);
        p.copy=p.copy&&field.copy;
      }
      return p;
    }
    if(rhs.length===1&&rhs[0].startsWith('"')){
      const p=new LocalPlace(name,"str");
      p.text=decodeRustString(rhs[0].slice(1,-1));
      return p;
    }
    if(rhs[0]==="&"&&rhs[2]?.startsWith("["))return this.view(rhs);
    if(rhs[0]==="&"){
      let i=1;
      const raw=rhs[i]==="raw";
      if(raw)i++;
      const writable=rhs[i]==="mut";
      if(writable||raw&&rhs[i]==="const")i++;
      let target=this.locals.get(rhs[i++]);
      if(!(target instanceof LocalPlace)||target.moved)throw SyntaxError("unavailable borrow");
      while(rhs[i]==="."){
        if(!(target instanceof LocalPlace))throw TypeError("borrow");
        target=target.field(rhs[i+1]);
        i+=2;
      }
      if(!(target instanceof LocalPlace)||i!==rhs.length)throw SyntaxError("unsupported borrow");
      if(writable&&!target.mutable)throw SyntaxError("E0596 immutable borrow target");
      const ref=new LocalPlace(name,raw?"ptr":"ref",writable);
      this.refs.set(ref,target);
      ref.copy=raw||!writable;
      return ref;
    }
    const owner=this.defs.get(rhs[0]);
    const variant=owner&&rhs[1]==="::"?rhs[2]:"";
    const def=variant?owner?.variants.get(variant):owner;
    if(variant&&!def)throw SyntaxError("unknown variant "+variant);
    if(variant&&def instanceof RecordDef){
      if(!def.payload){
        if(rhs.length!==3)throw SyntaxError("expected unit constructor");
        const p=new LocalPlace(name,owner!.name,mut);
        p.variant=variant;
        p.copy=owner!.copy;
        return p;
      }
      if(!rhs[3]?.startsWith(def.payload))throw SyntaxError("missing variant payload");
    }
    const group=variant?rhs[3]:def?rhs[1]:rhs[0];
    const tuple=group.startsWith("(")&&this.g.body(group).includes(",");
    if(def||tuple){
      if(rhs.length!==(variant?4:def?2:1))throw SyntaxError("unsupported constructor expression");
      const p=new LocalPlace(name,owner?.name??"tuple",mut);
      p.variant=variant;
      let layout=owner&&(!variant||owner.repr.int||owner.repr.c)?this.cx.layout_of(this.ty([owner.name])):undefined;
      if(variant&&owner&&layout){
        let index=0;
        for(const key of owner.variants.keys()){if(key===variant)break;index++;}
        layout=layout.variant(index);
      }
      let index=0;
      for(const part of split(this.g.body(group))){
        const named=group.startsWith("{");
        const field=named?part[0]:String(index++);
        const value=named&&part[1]===":"?part.slice(2):part;
        const spec=def?.fields.get(field);
        if(def&&!spec||p.fields.has(field))throw SyntaxError("invalid field "+field);
        const pos=def?fieldIndex(def,field):0;
        const offset=layout instanceof LayoutData?layout.offset(pos):undefined;
        const local=this.fresh()+(offset instanceof Size?"_"+offset.bytes:"");
        p.fields.set(field,this.bind(local,value,mut,spec));
      }
      if(def&&def.fields.size!==p.fields.size)throw SyntaxError("E0063 missing fields");
      p.copy=owner?owner.copy:true;
      for(const field of p.fields.values())if(!(field instanceof LocalPlace)||!field.copy)p.copy=false;
      return p;
    }
    const type=annotation[0]??"";
    const text=this.expr(rhs);
    this.code+="let "+(mut?"mut ":"")+name+(type?":"+type:"")+" = "+text+";\n";
    return new LocalPlace(name,type,mut);
  }
  // Scalar replacement retains the discriminant of a known constructor.
  // Resolve only that arm. Dynamic enum values need runtime tag dispatch.
  matchValue(value:LocalPlace,arms:string[],borrowed:boolean):string{
    if(!(value instanceof LocalPlace))throw TypeError("enum place");
    if(value.moved)throw SyntaxError("E0382 moved enum");
    const def=this.defs.get(value.type);
    if(!def||!def.variants.size)throw TypeError("enum match");
    const covered=new Set<string>();
    let chosen:string[]|undefined,wild=false,bindings=new Map<string,string>();
    for(const arm of split(arms)){
      const arrow=arm.indexOf("=>");
      if(arrow<1)throw SyntaxError("match arm");
      let current:Map<string,string>|undefined;
      if(arm[0]==="_")wild=true;
      else{
        if(arm[1]!=="::"||![value.type,"Self"].includes(arm[0])||!def.variants.has(arm[2]))
          throw SyntaxError("variant pattern");
        covered.add(arm[2]);
        current=variantBindings(this.g,def.variants.get(arm[2])!,arm.slice(3,arrow));
      }
      if(!chosen&&(wild||arm[2]===value.variant)){
        chosen=arm;
        if(current)bindings=current;
      }
    }
    if(!chosen||!wild&&covered.size!==def.variants.size)throw SyntaxError("E0004 non-exhaustive match");
    const saved=this.locals;
    this.locals=new Map<string,LocalPlace>();
    for(const [key,local] of saved)this.locals.set(key,local);
    const arrow=chosen.indexOf("=>");
    for(const [name,key] of bindings){
      const field=value.field(key);
      if(borrowed&&!this.refs.has(field)){
        const ref=new LocalPlace(name,"ref");
        this.refs.set(ref,field);
        this.locals.set(name,ref);
      }else this.locals.set(name,field);
    }
    const result=this.expr(chosen.slice(arrow+1));
    this.locals=saved;
    return "("+result+")";
  }
  expr(tokens:string[]):string{
    let out="";
    for(let i=0;i<tokens.length;i++){
      let t=tokens[i];
      if(t==="&"&&tokens[i+2]?.startsWith("[")&&this.g.body(tokens[i+2]).includes("..")){
        const view=this.view(tokens.slice(i,i+3));
        if(!(view instanceof LocalPlace)||view.text===undefined)throw SyntaxError("expected string slice");
        out+=view.read()+" ";
        i+=2;continue;
      }
      if(t==="match"){
        const value=this.locals.get(tokens[i+1]);
        if(value instanceof LocalPlace&&value.variant){
          out+=this.matchValue(value,this.g.body(tokens[i+2]),tokens[i+1]==="self");
          i+=2;continue;
        }
      }
      if((t==="std"||t==="core")&&tokens[i+2]==="mem"&&tokens[i+3]==="::")t=tokens[i+=4];
      if((t==="size_of"||t==="align_of")&&tokens[i+1]==="::"&&tokens[i+2]==="<"){
        const end=tokens.indexOf(">",i+3);
        if(end<0||this.g.body(tokens[end+1]).length)throw SyntaxError("layout query");
        out+=this.query(t,tokens.slice(i+3,end))+"usize ";
        i=end+1;continue;
      }
      if(t==="offset_of"&&tokens[i+1]==="!"){
        out+=this.query(t,this.g.body(tokens[i+=2]))+"usize ";continue;
      }
      const deref=t==="*"&&(i===0||["=","+","-","*","/",",","return"].includes(tokens[i-1]));
      if(deref)t=tokens[++i];
      let place=this.locals.get(t);
      if(place instanceof LocalPlace){
        place=place.dereference(this.refs.get(place),deref,this.unsafeDepth>0,tokens[i+1]==="=");
        if(tokens[i+1]?.startsWith("[")){
          const key=this.g.body(tokens[++i]);
          if(key.length!==1||!Number.isInteger(Number(key[0])))throw SyntaxError("expected constant index");
          place=place.field(key[0]);
        }
        while(tokens[i+1]==="."){
          if(!(place instanceof LocalPlace))throw TypeError("field");
          const key=tokens[i+=2];
          if((key==="len"||key==="is_char_boundary")&&tokens[i+1]?.startsWith("(")){
            const args=this.g.body(tokens[++i]);
            if(key==="len"&&!args.length)out+=place.len()+"usize ";
            else if(key==="is_char_boundary"&&args.length===1&&Number.isInteger(Number(args[0])))
              out+=(place.isBoundary(Number(args[0]))?"true ":"false ");
            else throw SyntaxError("slice method");
            place=undefined;break;
          }
          const method=this.defs.get(place.recordName())?.methods.get(key);
          if(method&&tokens[i+1]?.startsWith("(")){
            if(this.g.body(tokens[++i]).length)throw SyntaxError("method arguments");
            const old=this.locals.get("self");
            this.locals.set("self",place);
            out+="("+this.expr(method)+") ";
            if(old)this.locals.set("self",old);else this.locals.delete("self");
            place=undefined;break;
          }
          place=place.field(key);
          if(!(place instanceof LocalPlace))throw TypeError("field");
          if(tokens[i+1]?.startsWith("[")){
            const sub=this.g.body(tokens[++i]);
            if(sub.length!==1||!/^\d+$/.test(sub[0]))throw SyntaxError("expected constant index");
            place=place.field(sub[0]);
          }
        }
        if(!(place instanceof LocalPlace))continue;
        t=place.read();
      }
      const group=this.g.nodes.get(t);
      if(group){
        const open=t[0];
        t=open+this.expr(group)+(open==="("?")":open==="["?"]":"}");
      }
      out+=String(t)+" ";
    }
    return out;
  }
  block(list:string[]){
    const saved=this.locals,scope=this.scope;
    this.locals=new Map<string,LocalPlace>();
    for(const [k,v] of saved)this.locals.set(k,v);
    this.scope=new ValueScope<LocalPlace>();
    this.statements(list);
    for(const p of build_scope_drops(this.scope))this.destroy(p);
    this.scope=scope;
    this.locals=saved;
  }
  statements(list:string[]){
    for(let i=0;i<list.length;){
      if(list[i].startsWith("{")){
        this.block(this.g.body(list[i++]));
        continue;
      }
      if(list[i]==="unsafe"){
        this.unsafeDepth++;
        this.block(this.g.body(list[i+1]));
        this.unsafeDepth--;
        i+=2;continue;
      }
      if(list[i]==="while"){
        let j=i+1;
        while(j<list.length&&!list[j].startsWith("{"))j++;
        this.code+="while "+this.expr(list.slice(i+1,j))+" {\n";
        this.block(this.g.body(list[j]));
        this.code+="}\n";
        i=j+1;
        continue;
      }
      if(list[i]==="for"){
        let j=i+1;
        while(j<list.length&&!list[j].startsWith("{"))j++;
        this.loop(list.slice(i,j),this.g.body(list[j]));
        i=j+1;continue;
      }
      const stop=list.indexOf(";",i);
      const stmt=list.slice(i,stop<0?list.length:stop);
      i=stop<0?list.length:stop+1;
      if(stmt[0]==="let"){
        const eq=stmt.indexOf("=");
        const mut=stmt[1]==="mut";
        const name=stmt[mut?2:1];
        if(eq<0)throw SyntaxError("expected initializer");
        const colon=stmt.indexOf(":");
        const spec=colon<0?[]:stmt.slice(colon+1,eq);
        const pat=stmt.slice(mut?2:1,colon<0?eq:colon);
        const p=this.bind(this.g.nodes.has(name)||pat.length>1?this.fresh():name,stmt.slice(eq+1),mut,spec);
        this.pattern(pat,p);
      }else if(stmt[0]==="drop"&&stmt.length===2){
        const args=this.g.body(stmt[1]);
        const p=this.locals.get(args[0]);
        if(args.length!==1||!(p instanceof LocalPlace)||p.moved)throw SyntaxError("E0382 drop");
        this.destroy(p);
        this.consume(p);
      }else if(stmt[1]==="."&&(stmt[3]==="+="||stmt[3]==="-=")){
        const owner=this.locals.get(stmt[0]);
        if(!(owner instanceof LocalPlace)||!owner.mutable)throw TypeError("E0594 "+stmt[0]);
        const lhs=this.expr(stmt.slice(0,3));
        this.code+=lhs+" = "+lhs+stmt[3][0]+" ("+this.expr(stmt.slice(4))+");";
      }else if(stmt[1]==="+="||stmt[1]==="-="){
        this.code+=stmt[0]+" = "+stmt[0]+" "+stmt[1][0]+" ("+this.expr(stmt.slice(2))+");";
      }else this.code+=this.expr(stmt)+(stop<0?"":";\n");
    }
  }
}

export function lowerAggregates(source:string,dispatch=new ProgramRuntime(),filename=""){
  const textSyntax=source.includes("args")||source.includes("exit")||source.includes("read")||
    source.includes("path")||source.includes("metadata")||source.includes("map")||
    source.includes("Result")||source.includes("File")||source.includes("BufReader")||source.includes("Vec")||source.includes("vec")||
    source.includes("mod")||source.includes("write")||source.includes("chunks")||source.includes("alloc")||source.includes("test")||
    source.includes("chars")&&source.includes("map")||
    source.includes("Ord")||source.includes("swap")||source.includes("mut")&&source.includes("[");
  if(!source.includes("main")||!textSyntax&&!source.includes("struct")&&!source.includes("enum")&&!source.includes("[")&&!source.includes("is_char_boundary")&&!source.includes("&")&&!source.includes(",")&&!source.includes("<")&&!source.includes("|")&&!source.includes("trait"))return source;
  const groups=new Groups(source);
  const root=groups.root;
  const entry=root.indexOf("main");
  if(root[entry-1]!=="fn"||!root[entry+1]?.startsWith("(")||groups.body(root[entry+1]).length)return source;
  if(textSyntax){
    const text=lowerFileProgram(groups,source,dispatch,filename);
    if(text!==undefined)return text;
  }
  if(!root[entry+2]?.startsWith("{"))return source;
  if(source.includes("args"))dispatch.resolveArgumentCalls(groups,source);
  if(hasGenericItems(groups)){
    new Specializer(groups,source,dispatch).run();
    return new Aggregates(groups,source).run();
  }
  let active=root.includes("struct")||root.includes("enum");
  for(const tokens of groups.nodes.values())for(let i=0;i<tokens.length;i++){
    const token=tokens[i];
    if(token.startsWith("[")||token==="is_char_boundary"||token==="&"&&tokens[i-1]==="=")active=true;
    if(token.startsWith("(")&&(tokens[i-1]==="let"||tokens[i-1]==="=")&&groups.body(token).includes(","))active=true;
  }
  if(!active)return dispatch.readers.size?groups.render(root):source;
  return new Aggregates(groups,source).run();
}
