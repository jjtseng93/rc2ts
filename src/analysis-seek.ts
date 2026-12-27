// Each rule binds fields in the enclosing impl, so inserting or reordering
// a method cannot silently redirect a call to another member.
import {indent} from "./record-code";
import {typeName} from "./record-fields";
import {shape,type Capture} from "./record-repetitions";
import {substitute} from "./visitor-walker";

const rules:[string,string][]=[
  ["pub fn @fn(&self)->&@generic::@domain{&self.@state}",
   "@fn(): @generic[\"@domain\"] { return this.@state; }"],
  ["pub fn @fn(&self)->&'@borrow @module::@bodyType<'@life>{self.@body}",
   "@fn(): @module.@bodyType<$@life> { return this._@body; }"],
  ["pub fn @access(&self)->&@generic{&self.@results.@analysis}",
   "@access(): @generic { return deref(this.@results).@analysis; }"],
  [`fn new(@body:&'@borrow @module::@bodyType<'@life>,@results:@cow<'@borrow,@resultType<'@life,@generic>>)->Self{
    let @val=@results.@analysis.@bottom(@body);
    @cursor {@body,@results,@reset:true,@state:@val,@pos:@position::@entryPos(@module::@start),
      #[cfg(debug_assertions)] @mask:@module::@path::@reach(@body),}
  }`,`private constructor(@body: @module.@bodyType<$@life>, @results: @cow<$@borrow, @resultType<$@life, @generic>>) {
    let @val = deref(@results).@analysis.@bottom(@body);
    let self = this;
    self._@body = @body;
    self.@results = @results;
    self.@reset = true;
    self.@state = @val;
    self.@pos = @position.@entryPos(@module.@start);
    self.@mask = @module.@path.@reach(@body);
}`],
  ...["borrowed","owned"].map((k,i):[string,string]=>[
    `pub fn @fn(@input:&'@borrow @module::@bodyType<'@life>,@arg:${i?"":"&'@borrow "}@resultType<'@life,@generic>)->Self{
       Self::new(@input,@cow::@${k}(@arg))
    }`,`static @fn<$@borrow, $@life, @generic extends @analysisType<$@life>>(@input: @module.@bodyType<$@life>, @arg: @resultType<$@life, @generic>) {
    return new @cursor<$@borrow, $@life, @generic>(@input, ["@${k}", @arg]);
}`]),
  [`pub(super) fn @seekEntry(&mut self,@b:@index){
     assert!(self.@mask.contains(@b));self.@state.clone_from(&self.@results.@entries[@b]);
     self.@pos=@position::@entryPos(@b);self.@reset=false;
   }`,`@seekEntry(@b: @index) {
    let self = this;
    assert(self.@mask.contains(@b));
    self.@state.clone_from(deref(self.@results).@entries.at(@b));
    self.@pos = @position.@entryPos(@b);
    self.@reset = false;
}`],
  ...["forward","backward"].map((k,i):[string,string]=>[
    `pub fn @fn(&mut self,@b:@index){
       if @generic::@direction::@${k}{self.@seekEntry(@b)}
       else {self.@seek(${i?"self.@body.@lastLoc(@b)":"@b.@firstLoc()"},@tag::@primary)}
    }`,`@fn(@b: @index) {
    let self = this;
    if (self.@access().@direction.@${k}) {
        self.@seekEntry(@b);
    } else {
        self.@seek(${i?"self._@body.@lastLoc(@b)":"{ @block: @b, @offset: 0 }"}, @tag.@primary);
    }
}`]),
  ...["early","primary"].map(k=>[
    "pub fn @fn(&mut self,@arg:@location){self.@seek(@arg,@tag::@"+k+")}",
    "@fn(@arg: @location) { this.@seek(@arg, @tag.@"+k+"); }"] as [string,string]),
  [`pub fn @fn(&mut self,@f:impl FnOnce(&@generic,&mut @generic::@domain)){
     @f(&self.@results.@analysis,&mut self.@state);
     self.@reset=true;
   }`,`@fn(@f: (analysis: @generic, state: @generic["@domain"]) => void) {
    let self = this;
    @f(deref(self.@results).@analysis, self.@state);
    self.@reset = true;
}`],
];

const steps:[string,string][]=[
  ["assert!(@target<=self.@body.@lastLoc(@target.@block));",
   "assert(@target.@offset <= self._@body.@lastLoc(@target.@block).@offset);"],
  [`if self.@reset||self.@pos.@block!=@target.@block{
     self.@seekEntry(@target.@block);
   }else if let Some(@cur)=self.@pos.@current{
     let mut @ord=@cur.@offset.cmp(&@target.@offset);
     if @generic::@direction::@backward{@ord=@ord.reverse()}
     match @ord.then_with(||@cur.@field.cmp(&@effect)){
       Ordering::Equal=>return,
       Ordering::Greater=>self.@seekEntry(@target.@block),
       Ordering::Less=>{}
     }
   }`,`if (self.@reset || self.@pos.@block != @target.@block) {
    self.@seekEntry(@target.@block);
} else if (self.@pos.@current) {
    let @cur = self.@pos.@current;
    let @ord: number = Ord.cmp(@cur.@offset, @target.@offset);
    if (self.@access().@direction.@backward) {
        @ord = -@ord;
    }
    switch (@ord || Ord.cmp(@cur.@field, @effect)) {
        case Ordering.Equal: return;
        case Ordering.Greater: self.@seekEntry(@target.@block); break;
        case Ordering.Less: break;
    }
}`],
  ["debug_assert_eq!(@target.@block,self.@pos.@block);","debug_assert_eq(@target.@block, self.@pos.@block);"],
  ["let @data=&self.@body[@target.@block];","let @data = self._@body.@blocks.at(@target.@block);"],
  [`let @initial=self.@pos.@current.map_or_else(
    ||@generic::@direction::@first(@data),|@local|@generic::@direction::@next(@local),
  );`,`let @initial = self.@pos.@current === None
    ? self.@access().@direction.@first(@data)
    : self.@access().@direction.@next(self.@pos.@current);`],
  ["let @end=@effect.@build(@target.@offset);","let @end = @build(@effect, @target.@offset);"],
  ["let mut @idx=@initial;","let @idx = @initial;"],
  [`loop{
    self.@results.@analysis.@apply(&mut self.@state,@target.@block,@data,@idx);
    if @idx==@end{break;}
    @idx=@generic::@direction::@next(@idx);
  }`,`while (true) {
    self.@access().@apply(self.@state, @target.@block, @data, @idx);
    if (@idx.@field === @end.@field && @idx.@offset === @end.@offset) {
        break;
    }
    @idx = self.@access().@direction.@next(@idx);
}`],
  ["self.@pos=@position{@block:@target.@block,@current:Some(@end)};",
   "self.@pos = { @block: @target.@block, @current: Some(@end) };"]
];
rules.push(["fn @seek(&mut self,@target:@location,@effect:@tag){"+steps.map(x=>x[0]).join("\n")+"}",
  "private @seek(@target: @location, @effect: @tag) {\n"+indent(["let self = this;",...steps.map(x=>x[1])].join("\n"))+"\n}"]);

export function cursorMethod(row:string[],names:Capture){
  for(const [pattern,template] of rules){
    const n=shape(row,pattern,{...names});
    if(!n)continue;
    for(const key of Object.keys(n))if(!["fn","b","input","arg","f"].includes(key))names[key]=n[key];
    return ()=>substitute(n.b===names.block?template.replace("@block: @b,","@block,"):template,{...names,...n});
  }
  throw SyntaxError("unhandled cursor method "+typeName(row[row.indexOf("fn")+1]));
}
