import {distinct} from "./expansion-bridge";
import type {Row} from "./item-syntax";
import {memberName} from "./record-fields";
import {shape,type Capture} from "./record-repetitions";
import {need} from "./traversal-model";

const bounds=`let @lo=@lower(@range.clone());
  let Some(@hi)=@upper(self.@domain,@range)else{return %;};
  if @lo>@hi{return %;}`;
const limits=`let @lo = @lower(@range.clone())
    let @hi = @upper(self.@domain, @range)
    if (@hi === None) { return % }
    if (@lo > @hi) { return % }`;

export const extra=[
  ["clear","pub fn @clear(&mut self){self.@map.clear();}", "@clear() { this.@map.clear() }"],
  ["empty","pub fn @empty(&self)->bool{self.@map.is_empty()}","@empty(): boolean { return this.@map.is_empty() }"],
  ["intersects",`pub fn @intersects(&self,@range:impl RangeBounds<@I>+Clone)->bool{
    ${bounds.replaceAll("%","false")}
    let Some(@last)=self.@map.partition_point(|@r|@r.0<=@hi).checked_sub(1)else{return false;};
    let (_,@prev)=&self.@map[@last];@lo<=*@prev
  }`,`@intersects(@range: RangeBounds<@I>): boolean {
    let self = this
    ${limits.replaceAll("%","false")}
    let @last = checked_sub(self.@map.partition_point(@r => @r[0] <= @hi), 1)
    if (@last === None) { return false }
    let [_, @prev] = self.@map.at(@last)
    return @lo <= @prev
}`],
  ["unset",`pub fn @unset(&self,@range:impl RangeBounds<@I>+Clone)->Option<@I>{
    ${bounds.replaceAll("%","None")}
    let Some(@last)=self.@map.partition_point(|@r|@r.0<=@lo).checked_sub(1)else{return Some(@I::new(@lo as usize));};
    let (_,@prev)=self.@map[@last];
    if @lo>@prev{Some(@I::new(@lo as usize))}
    else if @prev<@hi{Some(@I::new(@prev as usize+1))}else{None}
  }`,`@unset(@range: RangeBounds<@I>): Option<@I> {
    let self = this
    ${limits.replaceAll("%","None")}
    let @last = checked_sub(self.@map.partition_point(@r => @r[0] <= @lo), 1)
    if (@last === None) { return Some(@I.new(@lo as usize)) }
    let [_, @prev] = self.@map.at(@last)
    if (@lo > @prev) {
        return Some(@I.new(@lo as usize))
    } else if (@prev < @hi) {
        return Some(@I.new(@prev as usize + 1))
    } else {
        return None
    }
}`],
  ["superset",`pub fn @superset(&self,@other:&@set<@I>)->bool where @I:Step,{
    let mut @it=self.@intervals();
    let mut @current=None;
    let @test=|@sup:RangeInclusive<@I>,@sub:RangeInclusive<@I>,@current:&mut Option<RangeInclusive<@I>>|{
      if @sup.last<@sub.start{None}
      else if @sup.last>=@sub.last&&@sup.start<=@sub.start{*@current=Some(@sup);Some(true)}
      else{Some(false)}
    };
    @other.@intervals().all(|@sub|{
      @current.take().and_then(|@sup|@test(@sup,@sub,&mut @current))
        .or_else(||@it.find_map(|@sup|@test(@sup,@sub,&mut @current))).unwrap_or(false)
    })
  }`,`@superset(@other: @set<@I>): boolean {
    let self = this
    let @it = self.@intervals()
    let @current: Option<RangeInclusive<@I>> = None
    let @test = (@sup: RangeInclusive<@I>, @sub: RangeInclusive<@I>) => {
        if (@sup.last < @sub.start) {
            return None
        } else if (@sup.last >= @sub.last && @sup.start <= @sub.start) {
            @current = Some(@sup)
            return Some(true)
        } else {
            return Some(false)
        }
    }
    return @other.@intervals().all(@sub => {
        let previous = @current
        @current = None
        return (previous === None ? None : @test(previous, @sub))
            ?? @it.find_map(@sup => @test(@sup, @sub)) ?? false
    })
}`],
  ["disjoint",`pub fn @disjoint(&self,@other:&@set<@I>)->bool where @I:Step,{
    let @helper=move||{
      let mut @left=self.@intervals();let mut @right=@other.@intervals();
      let mut @first=@left.next()?;let mut @second=@right.next()?;
      loop{
        if @first.last<@second.start{@first=@left.next()?;continue;}
        if @second.last<@first.start{@second=@right.next()?;continue;}
        return Some(false);
      }
    };
    @helper().unwrap_or(true)
  }`,`@disjoint(@other: @set<@I>): boolean {
    let self = this
    let @helper = () => {
        let @left = self.@intervals()
        let @right = @other.@intervals()
        let @first = @left.next()
        if (@first === None) return None
        let @second = @right.next()
        while (@first !== None && @second !== None) {
            if (@first.last < @second.start) {
                @first = @left.next()
                continue
            }
            if (@second.last < @first.start) {
                @second = @right.next()
                continue
            }
            return Some(false)
        }
        return None
    }
    return @helper() ?? true
}`],
  ["all",`pub fn @all(&mut self){
    self.@clear();if let Some(@hi)=self.@domain.checked_sub(1){self.@map.push((0,@hi.try_into().unwrap()));}
    debug_assert!(self.@check());
  }`,`@all() {
    let self = this
    self.@clear()
    let @hi = checked_sub(self.@domain, 1)
    if (@hi !== None) { self.@map.push([0, @I.new(@hi)]) }
    debug_assert(self.@check())
}`],
  ["union",`pub fn @union(&mut self,@other:&@set<@I>)->bool where @I:Step,{
    assert_eq!(self.@domain,@other.@domain);
    if self.@map.len()<@other.@map.len(){
      let @backup=self.clone();self.@map.clone_from(&@other.@map);return self.@union(&@backup);
    }
    let mut @changed=false;
    for @range in @other.@intervals(){@changed|=self.@push_range(@range);}
    debug_assert!(self.@check());@changed
  }`,`@union(@other: @set<@I>): boolean {
    let self = this
    assert_eq(self.@domain, @other.@domain)
    if (self.@map.len() < @other.@map.len()) {
        let @backup = self.clone()
        self.@map.clone_from(@other.@map)
        return self.@union(@backup)
    }
    let @changed = false
    for (let @range of @other.@intervals().collect()) {
        @changed = self.@push_range(@range) || @changed
    }
    debug_assert(self.@check())
    return @changed
}`]
];

// A mutable reference to one component of the last pair must keep the
// original pair identity. Splice overwrites just that slot in Native.
export function appendRange(row:Row,a:Capture){
  const message=row.at(-4);
  if(!message||!/^"[^"\\@]*"$/.test(message))return;
  for(const point of [true,false]){
    const op=point?"append":"append_range",hi=point?"@lo":"@hi";
    const head=point?"@lo:@I":"@range:impl RangeBounds<@I>+Clone";
    const start=point?"let @lo=@lo.index()as u32;":bounds.replaceAll("%","");
    const cases=point?"if @lo==*@last{}else if @lo==*@last+1":"if @lo<=*@last+1";
    const pair="(@lo,"+hi+")";
    const match=shape(row,`pub fn @${op}(&mut self,${head}){
      ${start}
      if let Some((_,@last))=self.@map.last_mut(){
        assert!(*@last<=@lo);
        ${cases}{*@last=${hi};}else{self.@map.push(${pair});}
      }else{self.@map.push(${pair});}
      debug_assert!(self.@check(),${message});
    }`,{...a});
    if(!match)continue;
    const vars=point?[match.lo]:[match.lo,match.hi];
    distinct(["self","assert","debug_assert",match.last,...vars,...(point?[]:[match.range,a.lower,a.upper])]);
    need(message.match(/\{[^{}]+\}/g)?.join() === [...vars,"self"].map(k=>"{"+k+":?}").join(),"range message");
    const init=point?"":limits.replaceAll("%","")+"\n    ";
    const test=point?"if (@lo == @last[1]) { } else if (@lo == @last[1] + 1)":"if (@lo <= @last[1] + 1)";
    const render=`@${op}(${point?"@lo: @I":"@range: RangeBounds<@I>"}) {
    let self = this
    ${init}let @last = self.@map.last_mut()
    if (@last !== None) {
        assert(@last[1] <= @lo)
        ${test} {
            @last.splice(1, 1, ${hi})
        } else { self.@map.push([@lo, ${hi}]) }
    } else { self.@map.push([@lo, ${hi}]) }
    debug_assert(self.@check(), ${message}, ${point?"@lo":"@lo, @hi"}, self)
}`;
    return {op,code:render.replace(/@(\w+)/g,(_,k)=>memberName(match[k]))};
  }
}
