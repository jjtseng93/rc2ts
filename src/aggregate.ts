import {tokenize,FrontmatterAllowed} from "../output/rustc_lexer/src/lib.partial";

// Keep balanced groups as opaque handles in the parent list. Rust's lexer
// gives byte lengths, so indexing the JavaScript string would split Unicode.
class Groups {
  readonly nodes=new Map<string,string[]>();
  readonly root:string[]=[];
  constructor(source:string){
    let cursor=0;
    const lexer=tokenize(source,FrontmatterAllowed.No);
    let at=0,last=-1,current=this.root;
    const parents:string[][]=[],ends:string[]=[];
    for(let token=lexer.next();token!==null;token=lexer.next()){
      const start=at;
      at+=token.len;
      const from=cursor;
      for(let n=start;n<at;){
        const cp=source.codePointAt(cursor)!;
        cursor+=cp>65535?2:1;
        n+=cp<128?1:cp<2048?2:cp<65536?3:4;
      }
      const t=source.slice(from,cursor);
      if(t.trim()===""||t.startsWith("//"))continue;
      if(t.startsWith("/*")){
        if(!t.endsWith("*/"))throw SyntaxError("unterminated comment");
        continue;
      }
      if(t==="("||t==="["||t==="{"){
        const id=t+this.nodes.size;
        current.push(id);
        parents.push(current);
        ends.push(t==="("?")":t==="["?"]":"}");
        current=[];
        this.nodes.set(id,current);
      }else if(t===")"||t==="]"||t==="}"){
        if(t!==ends.pop())throw SyntaxError("unexpected "+t);
        current=parents.pop()!;
      }else{
        const joint=last===start?current[current.length-1]+t:"";
        if(["::","=>","->","..","==","!=","&&","||","<=",">=","+=","-="].includes(joint))current.pop();
        else {current.push(t);last=at;continue;}
        current.push(joint);
      }
      last=at;
    }
    if(ends.length)throw SyntaxError("missing "+ends.pop());
  }
  body(id:string){
    const list=this.nodes.get(id);
    if(!list)throw SyntaxError("expected group");
    return list;
  }
}

import {LayoutCx,LayoutTy,ReprOptions,IntRepr,Integer,Size} from "./layout";

function split(list:string[],sep=","){
  const result:string[][]=[];
  let part:string[]=[];
  for(const token of list){
    if(token===sep){result.push(part);part=[];}
    else part.push(token);
  }
  if(part.length)result.push(part);
  return result;
}
class RecordDef {
  fields=new Map<string,string[]>();
  methods=new Map<string,string[]>();
  copy=false;
  repr=new ReprOptions();
  constructor(readonly name:string){}
}
function fieldIndex(def:RecordDef,name:string){
  let i=0;for(const key of def.fields.keys()){if(key===name)return i;i++;}return -1;
}
class Place {
  fields=new Map<string,Place>();
  moved=false;
  copy=true;
  constructor(readonly name:string,readonly type="",readonly mutable=false){}
  field(key:string):Place{
    if(this.moved)throw SyntaxError("E0382 use of moved value");
    const field=this.fields.get(key);
    if(!field)throw SyntaxError("E0609 unknown field "+key);
    return field;
  }
}
function integerBytes(name:string){
  const bits=name.slice(1);
  if(bits==="size")return 0;
  if(!["8","16","32","64","128"].includes(bits))throw TypeError("unsupported integer "+name);
  return Number(bits)/8;
}
class Aggregates {
  readonly defs=new Map<string,RecordDef>();
  readonly cx=new LayoutCx();
  readonly types=new Map<string,LayoutTy>();
  readonly locals=new Map<string,Place>();
  private seq=0;
  private prefix="__place";
  code="";
  constructor(readonly g:Groups,source:string){
    while(source.includes(this.prefix))this.prefix+="_";
  }
  fresh(){return this.prefix+(this.seq++);}
  ty(tokens:string[]):LayoutTy{
    const t=tokens[0];
    if(t==="&"||t==="*"){
      const target=tokens[tokens.length-1];
      const fat=target==="str"||target.startsWith("[")&&!this.g.body(target).includes(";");
      return new LayoutTy(t==="&"?"Ref":"RawPtr",[fat?this.ty([target]):new LayoutTy("Tuple")]);
    }
    if(t.startsWith("("))return new LayoutTy("Tuple",split(this.g.body(t)).map(p=>this.ty(p)));
    if(t.startsWith("[")){
      const parts=split(this.g.body(t),";");
      return new LayoutTy(parts.length===1?"Slice":"Array",[this.ty(parts[0])],parts.length===1?0:Number(parts[1][0]));
    }
    const cached=this.types.get(t);
    if(cached)return cached;
    const def=this.defs.get(t);
    if(def){
      const fields:LayoutTy[]=[];
      for(const spec of def.fields.values())fields.push(this.ty(spec));
      const ty=new LayoutTy("Adt",fields,0,def.repr);
      this.types.set(t,ty);
      return ty;
    }
    if(t==="str"||t==="bool"||t==="char")return new LayoutTy(t==="str"?"Str":t==="bool"?"Bool":"Char");
    if(t.startsWith("i")||t.startsWith("u"))return new LayoutTy(t.startsWith("i")?"Int":"Uint",[],integerBytes(t));
    throw TypeError("unknown layout "+t);
  }
  query(op:string,args:string[]){
    const ty=this.ty(args);
    if(!ty.is_sized(this.cx.tcx(),0))throw SyntaxError("E0277 unsized");
    const layout=this.cx.layout_of(ty);
    if(op==="size_of")return layout.size.bytes;
    if(op==="align_of")return layout.align;
    const def=this.defs.get(args[0]);
    const key=args[2];
    const index=def?fieldIndex(def,key):Number(key);
    const offset=layout.fields.offsets.at(index);
    if(index<0||!Number.isInteger(index)||!(offset instanceof Size))throw SyntaxError("E0609 offset_of");
    return offset.bytes;
  }
  declare(name:string,id:string,attrs:string[]){
    const def=new RecordDef(name);
    this.defs.set(name,def);
    for(const field of split(this.g.body(id))){
      if(field[0]==="pub")field.shift();
      if(id.startsWith("{")){
        if(field[1]!==":")throw SyntaxError("field declaration");
        def.fields.set(field[0],field.slice(2));
      }else def.fields.set(String(def.fields.size),field);
    }
    for(const attr of attrs){
      const [kind,group]=this.g.body(attr);
      if(kind==="derive")def.copy=this.g.body(group).includes("Copy");
      else if(kind==="repr"){
        let c=false,align=0,pack=0,int:IntRepr|undefined;
        for(const [option,value] of split(this.g.body(group))){
          if(option==="C")c=true;
          else if(option==="align")align=Number(this.g.body(value)[0]);
          else if(option==="packed")pack=value?Number(this.g.body(value)[0]):1;
          else if(option.startsWith("u"))int=new IntRepr(Math.log2(integerBytes(option)) as Integer);
          else throw SyntaxError("unsupported repr "+option);
        }
        def.repr=new ReprOptions(c,align,pack,int);
      }else throw SyntaxError("unsupported attribute "+kind);
    }
  }
  run(){
    const root=this.g.root;
    const functions:string[][]=[];
    let attrs:string[]=[];
    for(let i=0;i<root.length;){
      const kind=root[i++];
      if(kind===";"||kind==="pub")continue;
      if(kind==="#"){attrs.push(root[i++]);continue;}
      const name=root[i++];
      if(kind==="struct"){
        if(root[i]==="<"){while(i<root.length&&root[i++]!==">"){}}
        this.declare(name,root[i++],attrs);
        attrs=[];
      }else if(kind==="impl"){
        const def=this.defs.get(name);
        if(!def)throw SyntaxError("unknown impl "+name);
        const methods=this.g.body(root[i++]);
        for(let j=0;j<methods.length;){
          if(methods[j]==="pub")j++;
          if(methods[j++]!=="fn")throw SyntaxError("impl item");
          const method=methods[j++];
          const params=this.g.body(methods[j++]);
          if(params.join("")!=="&self")throw SyntaxError("expected &self");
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
    return this.code;
  }
  // Scalar replacement for local, non-escaping places. A constructor's
  // expressions execute once, in source order, regardless of memory order.
  bind(name:string,rhs:string[],mut:boolean,annotation:string[]=[]):Place{
    const def=this.defs.get(rhs[0]);
    const group=def?rhs[1]:rhs[0];
    const tuple=group.startsWith("(")&&this.g.body(group).includes(",");
    if(def||tuple){
      if(rhs.length!==(def?2:1))throw SyntaxError("unsupported constructor expression");
      const p=new Place(name,def?.name??"tuple",mut);
      const layout=def?this.cx.layout_of(this.ty([def.name])):undefined;
      let index=0;
      for(const part of split(this.g.body(group))){
        const named=group.startsWith("{");
        const field=named?part[0]:String(index++);
        const value=named&&part[1]===":"?part.slice(2):part;
        const spec=def?.fields.get(field);
        if(def&&!spec||p.fields.has(field))throw SyntaxError("invalid field "+field);
        const pos=def?fieldIndex(def,field):0;
        const offset=layout?layout.fields.offsets.at(pos):undefined;
        const local=this.fresh()+(offset instanceof Size?"_"+offset.bytes:"");
        p.fields.set(field,this.bind(local,value,mut,spec));
      }
      if(def&&def.fields.size!==p.fields.size)throw SyntaxError("E0063 missing fields");
      p.copy=def?def.copy:true;
      for(const field of p.fields.values())if(!field.copy)p.copy=false;
      return p;
    }
    const type=annotation[0]??"";
    const text=this.expr(rhs);
    this.code+="let "+(mut?"mut ":"")+name+(type?":"+type:"")+" = "+text+";\n";
    return new Place(name,type,mut);
  }
  expr(tokens:string[]):string{
    let out="";
    for(let i=0;i<tokens.length;i++){
      let t=tokens[i];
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
      let place=this.locals.get(t);
      if(place){
        if(place.moved)throw SyntaxError("E0382 use of moved value");
        while(tokens[i+1]==="."){
          const key=tokens[i+=2];
          const method=this.defs.get(place.type)?.methods.get(key);
          if(method&&tokens[i+1]?.startsWith("(")){
            if(this.g.body(tokens[++i]).length)throw SyntaxError("method arguments");
            const old=this.locals.get("self");
            this.locals.set("self",place);
            out+="("+this.expr(method)+") ";
            if(old)this.locals.set("self",old);else this.locals.delete("self");
            place=undefined;break;
          }
          place=place.field(key);
        }
        if(!place)continue;
        if(place.fields.size)throw SyntaxError("expected scalar field of "+t);
        t=place.name;
      }
      const group=this.g.nodes.get(t);
      if(group){
        const open=t[0];
        t=open+this.expr(group)+(open==="("?")":open==="["?"]":"}");
      }
      out+=t+" ";
    }
    return out;
  }
  block(list:string[]){
    for(let i=0;i<list.length;){
      const stop=list.indexOf(";",i);
      const stmt=list.slice(i,stop<0?list.length:stop);
      i=stop<0?list.length:stop+1;
      if(stmt[0]==="let"){
        const eq=stmt.indexOf("=");
        const mut=stmt[1]==="mut";
        const name=stmt[mut?2:1];
        if(eq<0)throw SyntaxError("expected initializer");
        const spec=stmt.slice(mut?4:3,eq);
        const p=this.bind(name,stmt.slice(eq+1),mut,spec);
        this.locals.set(name,p);
      }else this.code+=this.expr(stmt)+(stop<0?"":";\n");
    }
  }
}

export function lowerAggregates(source:string){
  if(!source.includes("main")||!source.includes("struct"))return source;
  const groups=new Groups(source);
  const root=groups.root;
  if(!root.includes("struct")||root[root.indexOf("main")-1]!=="fn")return source;
  return new Aggregates(groups,source).run();
}
