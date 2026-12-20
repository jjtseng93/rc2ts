// Two repeated enums can encode a set of categories and a catalogue of
// entries. The relationship is established by the expansion, including
// the lookup/error paths and each insertion into the reverse index.
import {parts,type Row} from "./item-syntax";
import {stringToken} from "./record-code";
import {memberName,typeName} from "./record-fields";
import {attributes,type RecordScope} from "./record-index";
import {concreteEnum,enumRule,metadata,requireShape,shape,type Capture,type Invocation,type Macro} from "./record-repetitions";
import {groupEnd,identifierToken} from "./rust";

function onlyRule(macro:Macro){
  if(macro.rules.length!==1)throw SyntaxError("expected one rule for "+macro.name);
  return macro.rules[0];
}

type RuleMethods=ReturnType<typeof enumRule>["methods"];
function methodsInOrder(methods:RuleMethods,forms:string[],names:Capture){
  if(methods.size!==forms.length)throw SyntaxError("unexpected number of generated enum methods");
  let i=0;
  for(const method of methods.values())requireShape(method,forms[i++],names);
}

const mapType="rustc_data_structures::fx::FxHashMap<super::@OuterClass,rustc_data_structures::fx::FxIndexSet<super::@Outer>,>";
const bucketPattern="$@tag:ident $@type:ident { $($@value:ident,)* }";
const entryPattern=`$@tag:ident $@type:ident $@bucket:ident {
  $( $@value:ident: $@primary:ident $(, $@extra:ident)* =
     [$@label:literal $(, $@alias:literal)*] $(% $@filter:ident)*, )*
  $( #@invalid = [$($@bad:literal),+] => $@message:literal, )*
}`;

// A label derived from a symbol can differ from the spelling of the
// identifier. Check the symbol values at the call site before using ids.
function buckets(macro:Macro,names:Capture){
  const rule=onlyRule(macro);
  requireShape(rule.pattern,bucketPattern,names);
  const {methods,tail}=enumRule(rule,names);
  const symbol="rustc_span::sym::$@value";
  methodsInOrder(methods,[
    "fn @name(self)->rustc_span::Symbol {match self {$(Self::$@value=>"+symbol+",)*}}",
    "fn @parse(@arg:rustc_span::Symbol)->Result<Self,&'static [rustc_span::Symbol]> {"+
    "match @arg {$("+symbol+"=>Ok(Self::$@value),)* _=>Err(&[$("+symbol+"),*]),}}"
  ],names);
  requireShape(tail,`pub(super) fn @create() -> ${mapType} {
    use rustc_data_structures::fx::FxHashMap;
    use rustc_data_structures::fx::FxIndexSet;
    use super::@OuterClass;
    let mut @map = FxHashMap::default();
    $(@map.insert(@OuterClass::$@tag($@type::$@value),FxIndexSet::default());)*
    @map
  }`,names);
}

function entries(macro:Macro,names:Capture){
  const rule=onlyRule(macro);
  requireShape(rule.pattern,entryPattern,names);
  const {methods,tail}=enumRule(rule,names);
  const prefix="@a:super::@Arch, @r:crate::@module::@Model, @f:&rustc_data_structures::fx::FxIndexSet<Symbol>, @t:&crate::@module::@Target,";
  const args="@a,@r,@f,@t,";
  const parse=[...methods.values()][2];
  const message=parse?.at(-5);
  if(!message||stringToken(message)===undefined)throw SyntaxError("expected a literal parse error");
  names.unknown=message;
  methodsInOrder(methods,[
    "fn @name(self)->&'static str {match self {$(Self::$@value=>$@label,)*}}",
    "fn @category(self)->$@bucket {match self {$(Self::$@value=>$@bucket::$@primary,)*}}",
    `fn @parse(@arg:&str)->Result<Self,&'static str> { match @arg {
        $( $($@alias)|* | $@label => Ok(Self::$@value), )*
        $( $($@bad)|* => Err($@message), )*
        _=>Err(${message}),
    }}`,
    `fn @validate(self,${prefix} @flag:bool,)->Result<(),&'static str> {
        match self { $(Self::$@value=>{ $($@filter(${args}@flag)?;)* Ok(()) })* }
    }`
  ],names);
  const insertion=(key:string)=>`if let Some(@set)=@map.get_mut(&@OuterClass::$@tag($@bucket::$@${key})) {
      @set.insert(@Outer::$@tag($@type::$@value));
    }`;
  const open=tail.indexOf("{");
  requireShape(tail.slice(0,open+1),`pub(super) fn @fill(${prefix} @map:&mut ${mapType},){`,names);
  const {attrs,end}=attributes(tail,open+1);
  if(!metadata(attrs))throw SyntaxError("unsupported map population attribute");
  requireShape(tail.slice(end),`use super::{@Outer,@OuterClass};
    $(if $($@filter(${args}false).is_ok() &&)* true {
       ${insertion("primary")}
       $(${insertion("extra")})*
    })*
  }`,names);
}

export function catalogRules(first:Macro,second:Macro){
  if(first.owner!==second.owner||first.name===second.name)throw SyntaxError("unrelated enum macros");
  const category:Capture=Object.create(null);
  buckets(first,category);
  const entry:Capture={Outer:category.Outer,OuterClass:category.OuterClass};
  entries(second,entry);
  for(const name of [category.name,category.parse,category.create,entry.name,entry.parse,entry.category,
      entry.validate,entry.fill,entry.Arch,entry.Model,entry.Target,entry.Outer,entry.OuterClass])typeName(name);
  return {category,entry};
}

export function pairedSlice(macro:Macro){
  const rule=onlyRule(macro);
  const names=shape(rule.pattern,"$(_: $($@plain:expr),+;)? $($@feature:ident: $($@gated:expr),+;)*");
  if(!names)throw SyntaxError("expected a table of values and optional symbols");
  requireShape(rule.expansion,`{
    use super::@item::*;
    &[ $($(($@plain,None),)*)? $($(($@gated,Some(rustc_span::sym::$@feature)),)*)* ]
  }`,names);
  return typeName(names.item);
}

function unique(values:string[]){
  if(!values.length||new Set(values).size!==values.length)throw SyntaxError("missing or duplicated catalogue labels");
  return values;
}

function labels(row:Row){
  return unique(parts(row,true).map(v=>{
    const label=v.length===1?stringToken(v[0]):undefined;
    if(label===undefined)throw SyntaxError("invalid string alias");
    return label;
  }));
}

export type Entry={id:string;classes:string[];names:string[];filters:string[]};
export type Catalog={tag:string;bucket:string;item:string;classes:string[];entries:Entry[];errors:[string[],string][]};

export function catalogInput(scope:RecordScope,first:Invocation,second:Invocation,invalid:string):Catalog{
  const a=first.input,b=second.input;
  if(a[0]!==b[0]||a[1]!==b[2]||a[1]===b[1]||a[2]!=="{"||b[3]!=="{"||
      groupEnd(a,2)!==a.length||groupEnd(b,3)!==b.length)throw SyntaxError("unrelated catalogue arguments");
  const tag=memberName(a[0]),bucket=typeName(a[1]),item=typeName(b[1]);
  const classes=unique(parts(a.slice(3,-1)).map(p=>{
    const id=memberName(p[0]);
    if(p.length!==1||scope.find(["rustc_span","sym",id])?.symbolValue!==id)
      throw SyntaxError("unverified class symbol "+id);
    return id;
  }));
  const entries:Entry[]=[],errors:[string[],string][]=[];
  const names=new Set<string>();
  const remember=(list:string[])=>{
    for(const name of list){
      if(names.has(name))throw SyntaxError("duplicate catalogue alias "+name);
      names.add(name);
    }
    return list;
  };
  for(let i=4;i<b.length-1;){
    if(b[i]==="#"){
      if(b[i+1]!==invalid||b[i+2]!=="="||b[i+3]!=="[")throw SyntaxError("invalid error declaration");
      const end=groupEnd(b,i+3),msg=stringToken(b[end+1]);
      if(b[end]!=="=>"||msg===undefined||b[end+2]!==",")throw SyntaxError("invalid alias diagnostic");
      errors.push([remember(labels(b.slice(i+4,end-1))),msg]);
      i=end+3;
      continue;
    }
    const id=memberName(b[i++]),keys:string[]=[];
    if(errors.length||b[i++]!==":")throw SyntaxError("expected catalogue row");
    for(;;){
      const name=b[i++];
      if(!identifierToken(name)||!classes.includes(name)||keys.includes(name))throw SyntaxError("invalid category "+name);
      keys.push(name);
      if(b[i]!==",")break;
      i++;
    }
    if(b[i++]!=="="||b[i]!=="[")throw SyntaxError("expected catalogue names");
    const end=groupEnd(b,i),filters:string[]=[];
    const values=remember(labels(b.slice(i+1,end-1)));
    i=end;
    while(b[i]==="%"){filters.push(typeName(b[i+1]));i+=2;}
    if(b[i++]!==",")throw SyntaxError("incomplete catalogue row");
    entries.push({id,classes:keys,names:values,filters});
  }
  concreteEnum(scope,first,bucket,classes);
  concreteEnum(scope,second,item,entries.map(r=>r.id));
  return {tag,bucket,item,classes,entries,errors};
}
