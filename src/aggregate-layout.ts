// A recursive classification over scalar, SIMD and aggregate layouts.
// Accept only verified destructuring and question-mark propagation. Keep
// private field folds local, and never turn a layout mismatch into a panic.
import {aggregateInputs} from "./aggregate-inputs";
import {bind,inside,print,read,type Captures} from "./choice-head";
import {distinct,sections} from "./expansion-bridge";
import {matchArms} from "./fragment";
import type {Row} from "./item-syntax";
import {indent,stringToken} from "./record-code";
import type {RecordIndex} from "./record-index";
import {need} from "./traversal-model";

function message(t:Row){
  const text=stringToken(t[0]);
  need(t.length===1&&text!==undefined,"layout panic message");
  return JSON.stringify(text);
}
function fieldKinds(form:Captures){
  const seen=new Set<string>();
  const lines=matchArms(inside(form.kinds)).map(({pattern,value})=>{
    const key=pattern[2];
    need(!seen.has(key),"duplicate fields pattern");
    seen.add(key);
    if(key==="Array"){
      const p=read(pattern,"FieldsShape::Array{@count,..}",form);
      const b=read(value,`{
        assert_eq!(@start,Size::ZERO);
        let @local=if @count>0{@layout.field(@cx,0).@walk(@cx)?}else{@data::@empty};
        return Ok((@local,@layout.size));
      }`,p);
      distinct([b.local[0],b.layout[0],b.cx[0],b.data[0],"pair","Try"]);
      return print(b,`case FieldsShape.Array:{
    assert_eq(@start,Size.ZERO)
    const @local=@layout.fields.count()>0?Try(@layout.field(@cx,0).@walk(@cx)):@data.@empty
    return pair({result:@local,total:@layout.size})
}`).replace("result:result,","result,");
    }
    if(key==="Primitive"){
      read(pattern,"FieldsShape::Primitive");
      return "case FieldsShape.Primitive:unreachable("+message(read(value,"{unreachable!(@@msg)}").msg)+")";
    }
    need(key==="Union"||key==="Arbitrary","aggregate field kind");
    read(pattern,key==="Union"?"FieldsShape::Union(_)":"FieldsShape::Arbitrary{..}");
    read(value,key==="Union"?"true":"false");
    return "case FieldsShape."+key+":"+print(form,"@union=")+value[0]+";break";
  });
  need(seen.size===4,"incomplete field match");
  return lines.join("\n");
}

function fieldFold(body:Row,form:Captures){
  const a=read(body,`{
    let @fold=|@layout:Self,@start:Size|->Result<(@data,Size),@error>{
      let @union=match @layout.fields @@kinds;
      let mut @result=@data::@empty;
      let mut @total=@start;
      for @i in 0..@layout.fields.count(){
        let @field=@layout.field(@cx,@i);
        if @field.trivial_abi{continue;}
        if !@union&&@total!=@layout.fields.offset(@i){return Err(@error);}
        @result=@result.@merge(@field.@walk(@cx)?)?;
        let @size=@field.size;
        if @union{@total=@total.max(@size);}else{@total+=@size;}
      }
      Ok((@result,@total))
    };
    let (mut @result,mut @total)=@fold(*self,Size::ZERO)?;
    match &self.variants{
      Variants::Single{..}|Variants::Empty=>{}
      Variants::Multiple{variants,..}=>{
        let @variantStart=@total;
        for @idx in variants.indices(){
          let (@vr,@vt)=@fold(self.for_variant(@cx,@idx),@variantStart)?;
          @result=@result.@merge(@vr)?;
          @total=@total.max(@vt);
        }
      }
    }
    if @total!=self.size{Err(@error)}else{
      match @result{
        @data::@full(_)=>{assert_ne!(@total,Size::ZERO);}
        @data::@empty=>{assert_eq!(@total,Size::ZERO);}
      }
      Ok(@result)
    }
  }`,form);
  distinct(["fold","layout","start","union","i","field","size","variantStart","idx","vr","vt","result","total","cx","data","error"]
    .map(k=>a[k][0]).concat("self","variants","pair","take","Try","max","eq","Size","Ok","Err","FieldsShape","Variants","repr","end"));
  const tag=a.data[0]+"Tag";
  return print(a,`const @fold=(@layout:TyAndLayout<@ty,@C>,@start:Size):Result<{result:@data,total:Size},@error>=>{
    let @union
    switch(@layout.fields.tag){
`)+indent(indent(fieldKinds(a)))+print(a,`
    }
    let @result=@data.@empty,@total=@start
    for(let @i=0;@i<@layout.fields.count();@i++){
        let @field=@layout.field(@cx,@i)
        if(@field.trivial_abi)continue
        if(!@union&&!eq(@total,@layout.fields.offset(@i)))return Err(@error)
        @result=Try(@result.@merge(Try(@field.@walk(@cx))))
        let @size=@field.size
        if(@union){@total=max(@total,@size)}else{@total=@total.add(@size)}
    }
    return pair({result:@result,total:@total})
}
let {result:@result,total:@total}=take(@fold(self,Size.ZERO))
switch(self.variants.kind){
    case Variants.Single:case Variants.Empty:break
    case Variants.Multiple:{
        const {variants}=self.variants
        const @variantStart=@total
        for(const @idx of variants.indices()){
            const {result:@vr,total:@vt}=take(@fold(self.for_variant(@cx,@idx),@variantStart))
            @result=Try(@result.@merge(@vr))
            @total=max(@total,@vt)
        }
    }
}
if(!eq(@total,self.size))return Err(@error)
else{
    switch(@result.tag){
        case ${tag}.@full:assert_ne(@total,Size.ZERO);break
        case ${tag}.@empty:assert_eq(@total,Size.ZERO)
    }
    return Ok(@result)
}`).replaceAll("{result:result,","{result,").replaceAll(",total:total}",",total}");
}

function walk(a:Captures){
  const cases=new Map<string,string>();
  for(const {pattern,value} of matchArms(inside(a.cases))){
    const p=bind(pattern,"BackendRepr::Scalar(@scalar)",a),v=bind(pattern,"BackendRepr::SimdVector{element,count:_}",a);
    let key:string,line:string;
    if(p){
      const b=read(value,`{let kind=RegKind::from_primitive(@scalar.primitive());Ok(@data::@full(Reg{kind,size:self.size}))}`,p);
      distinct([b.scalar[0],"self","repr","kind","RegKind","Ok",a.data[0]]);
      key="Scalar";
      line=print(b,`case BackendRepr.Scalar:{
    const @scalar=repr.data;let kind=RegKind.from_primitive(@scalar.primitive())
    return Ok(@data.@full({kind,size:self.size}))
}`);
    }else if(v){
      read(value,`{assert!(!self.is_zst());Ok(@data::@full(Reg{kind:RegKind::Vector{hint_vector_elem:element.primitive()},size:self.size,}))}`,v);
      key="SimdVector";
      line=print(a,`case BackendRepr.SimdVector:{
    const {element}=repr;assert(!self.is_zst())
    return Ok(@data.@full({kind:{Vector:{hint_vector_elem:element.primitive()}},size:self.size}))
}`);
    }else if(bind(pattern,"BackendRepr::SimdScalableVector{..}")){
      key="SimdScalableVector";
      line="case BackendRepr.SimdScalableVector:\n    unreachable("+message(read(value,"{unreachable!(@@msg)}").msg)+")";
    }else if(bind(pattern,"BackendRepr::Memory{sized:false}")){
      key="unsized";
      read(value,"Err(@error)",a);
      line=print(a,'if("sized" in repr&&!repr.sized)return Err(@error)');
    }else{
      read(pattern,"BackendRepr::ScalarPair{..}|BackendRepr::Memory{sized:true}");
      key="aggregate";
      line=fieldFold(value,a);
    }
    need(!cases.has(key),"duplicate layout pattern");
    cases.set(key,line);
  }
  need(cases.size===5,"missing layout case");
  const arms=[...cases].filter(([k])=>k!=="unsized"&&k!=="aggregate").map(([,line])=>line);
  arms.push("case BackendRepr.ScalarPair:\ncase BackendRepr.Memory:{\n"+
    indent(cases.get("unsized")!+"\n"+cases.get("aggregate")!)+"\n}");
  return print(a,`export function @walk<@ty extends TyAbiInterface<@C>,@C>(self:TyAndLayout<@ty,@C>,@cx:@C):Result<@data,@error>{
    const end=span("@walk",{self})
    try{
        const repr=self.backend_repr
        switch(repr.tag){
`)+indent(indent(indent(arms.join("\n"))))+print(a,`
        }
    }catch(e){if(e===Unit.stop)return Err(@error);throw e}finally{end()}
}`);
}

export function aggregateLayout(tokens:Row,open?:()=>RecordIndex){
  if(!open||!["TyAndLayout","BackendRepr","FieldsShape","Variants","RegKind","enum"].every(id=>tokens.includes(id)))return;
  const {header,imports,items,footer}=sections(tokens);
  if(!bind(imports,"use crate::{BackendRepr,FieldsShape,Size,TyAbiInterface,TyAndLayout,Variants};"))return;
  need(items.length===6,"layout items");
  const [reg,exported,choice,unit,methods,fold]=items;
  read(reg.body,"mod reg;");
  read(exported.body,"pub use reg::{Reg,RegKind};");
  const d=read(choice.body,"#[derive(Copy,Clone,Debug)]pub enum @data{@full(Reg),@empty,}");
  const e=read(unit.body,"#[derive(Copy,Clone,Debug)]pub struct @error;",d);
  const m=read(methods.body,`impl @data{
    pub fn @unit(self)->Option<Reg>{
      match self{@data::@full(@reg)=>Some(@reg),@data::@empty=>None,}
    }
    fn @merge(self,@other:@data)->Result<@data,@error>{
      match (self,@other){
        (@x,@data::@empty)|(@data::@empty,@x)=>Ok(@x),
        (@data::@full(@a),@data::@full(@b))=>{
          if @a!=@b{return Err(@error);}
          Ok(self)
        }
      }
    }
  }`,e);
  const a=read(fold.body,`impl<'@lt,@ty>TyAndLayout<'@lt,@ty>{
    #[tracing::instrument(skip(@cx),level="debug")]
    pub fn @walk<@C>(&self,@cx:&@C)->Result<@data,@error>where @ty:TyAbiInterface<'@lt,@C>+Copy,{
      match self.backend_repr @@cases
    }
  }`,m);
  const tag=a.data[0]+"Tag";
  const names="BackendRepr,FieldsShape,Size,TyAbiInterface,TyAndLayout,Variants,Reg,RegKind,reg_eq,eq,Some,max,Try,Unit,pair,take,None,Option,Result,Err,Ok,span,assert,assert_eq,assert_ne,unreachable";
  distinct(["walk","cx","data","error","ty","C","other","x","a","b"].map(k=>a[k][0]).concat(names.split(","),"end","self","repr",tag));
  distinct([a.unit[0],a.merge[0],"constructor","tag",a.reg[0]]);
  distinct([a.full[0],a.empty[0],"constructor","prototype"]);
  const code=walk(a),stem=aggregateInputs(open(),a.data[0],a.error[0],a.walk[0]);
  const notes=(i:typeof reg)=>[...i.docs,...i.comments];
  return [...header,...notes(reg),...notes(exported),
    'import {'+names+'} from "./'+stem+'.api"',"export {Reg,RegKind}","",
    ...notes(choice),...notes(methods),print(a,`export class @data{
    static @full(@reg:Reg){return new @data(@reg)}
    static get @empty(){return new @data(None)}
    private constructor(private @reg:Option<Reg>){}
    get tag(){return this.@reg?${tag}.@full:${tag}.@empty}
    @unit():Option<Reg>{
        return this.tag===${tag}.@full?Some(this.@reg!):None
    }
    @merge(@other:@data):Result<@data,@error>{
        if(@other.tag===${tag}.@empty||this.tag===${tag}.@empty){
            const @x=this.@reg?this:@other
            return Ok(@x)
        }
        const @a=this.@reg!,@b=@other.@reg!
        if(!reg_eq(@a,@b))return Err(@error)
        return Ok(this)
    }
}
enum ${tag}{@full,@empty}`),...notes(unit),
    print(a,"export const @error=new Unit()\nexport type @error=Unit"),
    ...notes(fold),code,...footer,""].join("\n");
}
