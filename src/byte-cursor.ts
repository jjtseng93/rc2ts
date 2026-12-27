// A pointer range over a borrowed &[u8]. Select operations by their bodies
// and the resolved trait, including the byte order and the EOF branches.
// Only this closed subset of the provider is emitted.
import type {Row} from "./item-syntax";
import {attributes,type RecordBinding,type RecordIndex,type RecordScope} from "./record-index";
import {shape,type Capture} from "./record-repetitions";
import {itemEnd} from "./rust";
import {decodeRustString} from "./unescape";
import {ensure,variable} from "./sequence-expr";
import {imports} from "./numeric-component";
import {checkSimilarity} from "./similarity";

function members(block:Row){
  const list:Row[]=[];
  for(let i=block.indexOf("{")+1;i<block.length-1;){
    const {attrs,end}=attributes(block,i);
    const next=itemEnd(block,end+Number(block[end]==="pub"));
    ensure(next>i&&next<block.length);
    if(block[end+Number(block[end]==="pub")]==="fn"&&attrs.every(a=>/^(inline|inline\(never\)|cold)$/.test(a.join(""))))
      list.push(block.slice(end,next));
    i=next;
  }
  return list;
}

function binding(owner:RecordScope,id:string,external?:string){
  const u=imports(owner.source().uses.flat()).uses.get(id);
  ensure(u&&u.path.at(-1)===id&&(!external||owner.find([id])?.external===external));
  return "use "+u.path.join("::")+";";
}

export function cursor(ctx:RecordIndex,record:RecordBinding,trait:RecordBinding){
  const {owner,name}=record,{items,implementations,tokens}=owner.source();
  ensure(record.kind==="struct"&&trait.kind==="trait");
  const row=items.get(name)?.row,contract=trait.owner.source().items.get(trait.name)?.row;
  ensure(row&&contract&&shape(contract.slice(0,contract.indexOf("{")),"pub trait @trait",{trait:trait.name}));
  for(const p of ["u8","u16","i16","usize"])ensure(owner.primitive(p));
  for(const p of ["Result","Ok","assert","panic"])ensure(owner.prelude(p));
  const n:Capture={record:name,trait:trait.name};
  ensure(shape(row,"pub struct @record<'@lt>{@start:*const u8,@current:*const u8,@end:*const u8,@marker:@phantom<&'@lt u8>,}",n));
  ensure(n.start==="start"&&n.end==="end");
  const t=owner.find([n.trait]);ensure(t?.owner.id===trait.owner.id&&t.name===trait.name);
  const uses=[binding(owner,n.phantom,"core::marker::PhantomData"),binding(owner,"Range","core::ops::range::Range"),binding(owner,n.trait)];
  const impl=(pattern:string)=>{
    const rows=implementations.filter(d=>shape(d.row.slice(0,d.row.indexOf("{")),pattern,{...n}));
    ensure(rows.length===1);return rows[0].row;
  };
  const inherent=impl("impl<'@lt> @record<'@lt>"),methods=impl("impl<'@lt> @trait for @record<'@lt>");
  const declared=members(contract),first=members(inherent),second=members(methods);
  const src:Row[]=[[],[]],code:Row=[];
  function take(matches:(row:Row)=>Capture|undefined,signature?:string){
    const rows=signature?second:first;
    for(const r of rows){
      const capture=matches(r);if(!capture)continue;
      Object.assign(n,capture);
      if(signature)ensure(declared.some(d=>shape(d,signature,{...n})));
      src[Number(!!signature)].push(r.join(" "));
      return;
    }
    throw SyntaxError("unverified byte cursor operation");
  }
  function method(pattern:string,signature?:string){
    take(r=>shape(r,pattern,{...n}),signature);
  }
  function emit(head:string,...lines:string[]){
    code.push("    "+head+" {",...lines.map(s=>"        "+s),"    }");
  }
  method("pub fn @new(@data:&'@lt [u8],@pos:usize)->Result<@record<'@lt>,()>{let @data=@data.strip_suffix(@suffix).ok_or(())?; let Range{start,end}=@data.as_ptr_range(); Ok(@record{start,@current:@data[@pos..].as_ptr(),end,@marker:@phantom})}");
  const at=tokens.findIndex((x,i)=>x===n.suffix&&tokens[i-1]==="const")-2,constant=tokens.slice(at,tokens.indexOf(";",at)+1);
  ensure(at>=0&&shape(constant.slice(0,-2),"pub const @suffix:&[u8]=",n)&&constant.at(-1)===";");
  const literal=constant.at(-2)!;ensure(/^b"[\x00-\x7f]*"$/.test(literal));
  const text=decodeRustString(literal.slice(2,-1));
  ensure([...text].every(ch=>ch.charCodeAt(0)<256));
  const {current:p,marker:m,phantom:f,data:d,pos:a,suffix}=n;
  emit(`public static ${n.new}(${d}_: Bytes, ${a}: usize): Result<${name}, null>`,
    `let ${d} = ${d}_.strip_suffix(${suffix});`,`if (!${d}) return Err(null);`,`let {start, end} = ${d}.as_ptr_range();`,
    `return Ok(new ${name}({start, ${p}: ${d}.slice(${a}).as_ptr(), end, ${m}: ${f}}));`);
  method("pub fn @split(&self,@index:usize)->@record<'@lt>{assert!(@index<=self.@len()); let @current=unsafe{self.start.add(@index)}; @record{start:self.start,@current,end:self.end,@marker:@phantom}}");
  emit(`public ${n.split}(${n.index}: usize): ${name}`,"let self = this;",`assert(${n.index} <= self.${n.len}());`,
    `let ${p} = self.start.add(${n.index});`,`return new ${name}({start: self.start, ${p}, end: self.end, ${m}: ${f}});`);
  for(const [key,field] of [["len","start"],["remaining",p]]){
    method(`pub fn @${key}(&self)->usize{unsafe{self.end.offset_from_unsigned(self.${field})}}`);
    emit(`public ${n[key]}(): usize`,"let self = this;",`return self.end.offset_from_unsigned(self.${field});`);
  }
  let message="";
  take(r=>{
    const str=r.at(-3);
    if(!str||!/^"[^{}]*"$/.test(str))return;
    message=JSON.stringify(decodeRustString(str.slice(1,-1)));
    return shape(r,`fn @exhausted()->!{panic!(${str})}`,{...n});
  });
  emit(`private static ${n.exhausted}(): never`,`panic(${message});`);
  method("pub fn @array<const @N:usize>(&mut self)->[u8;@N]{self.@raw(@N).try_into().unwrap()}");
  emit(`public ${n.array}(${n.N}: usize): Bytes`,"let self = this;",`return self.${n.raw}(${n.N}).try_into().unwrap();`);
  const eof=`${name}.${n.exhausted}();`,guard=`if (self.${p}.eq(self.end)) ${eof}`;
  for(const kind of ["u16","u8","i16"]){
    const signature=`fn @${kind}(&mut self)->${kind}`;
    if(kind==="u8"){
      method(signature+"{if self.@current==self.end{Self::@exhausted();}unsafe{let @byte=*self.@current; self.@current=self.@current.add(1); @byte}}",signature+";");
      emit(n.u8+"(): u8","let self = this;",guard,`let ${n.byte} = self.${p}.read();`,`self.${p} = self.${p}.add(1n);`,`return ${n.byte};`);
    }else{
      method(signature+`{${kind}::from_le_bytes(self.@array())}`,signature+";");
      emit(n[kind]+"(): "+kind,"let self = this;",`return ${kind}.from_le_bytes(self.${n.array}(2n));`);
    }
  }
  method("fn @raw(&mut self,@bytes:usize)->&'@lt [u8]{if @bytes>self.@remaining(){Self::@exhausted();} unsafe{let @slice=std::slice::from_raw_parts(self.@current,@bytes); self.@current=self.@current.add(@bytes); @slice}}","fn @raw(&mut self,@len_arg:usize)->&[u8];");
  ensure(owner.find(["std","slice","from_raw_parts"])?.external==="core::slice::raw::from_raw_parts");
  emit(`${n.raw}(${n.bytes}: usize): Bytes`,"let self = this;",`if (${n.bytes} > self.${n.remaining}()) ${eof}`,
    `let ${n.slice} = Bytes.from_raw_parts(self.${p}, ${n.bytes});`,`self.${p} = self.${p}.add(${n.bytes});`,`return ${n.slice};`);
  method("fn @peek(&self)->u8{if self.@current==self.end{Self::@exhausted();} unsafe{*self.@current}}","fn @peek(&self)->u8;");
  emit(n.peek+"(): u8","let self = this;",guard,`return self.${p}.read();`);
  method("fn @position(&self)->usize{unsafe{self.@current.offset_from_unsigned(self.start)}}","fn @position(&self)->usize;");
  emit(n.position+"(): usize","let self = this;",`return self.${p}.offset_from_unsigned(self.start);`);
  for(const [k,value] of Object.entries(n))if(k!=="new"||value!=="new")variable(value);
  const projection=(r:Row,i:number)=>r.slice(0,r.indexOf("{")+1).join(" ")+" "+src[i].join(" ")+" }";
  const source=[...uses,constant.join(" "),row.join(" "),projection(inherent,0),projection(methods,1)].join("\n");
  const ts=[
    'import {u16, i16, Struct, ConstPtr, Bytes, u8, usize, Err, Ok, Result, assert, '+f+', panic} from "@rc2ts/host";',
    `export const ${suffix} = Bytes.from(${JSON.stringify(text)});`,
    `export class ${name} extends Struct {`,
    ...["start",p,"end"].map(k=>`    declare private ${k}: ConstPtr<u8>;`),`    declare private ${m}: ${f}<u8>;`,
    ...code,"}",""
  ].join("\n");
  checkSimilarity(owner.file+" byte cursor",source,ts);
  return {spec:ctx.provide(owner,"byte",ts,ctx.relative(owner,"byte")),names:n};
}
