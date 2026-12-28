// A generic instruction stream may receive values with unrelated Ord and
// arithmetic implementations. Keep each concrete receiver in its own slot,
// preserving its methods as well as its Default implementation. The side is
// part of the TS type: two vectors can share code without sharing operands.
import type {Metric} from "./collection-pairs";
type Default<T>={default():T};

export class MetricFamily<A extends Metric<A>,B extends Metric<B>,Side extends 0|1>{
  private constructor(private readonly a:Default<A>,private readonly b:Default<B>,
    private readonly side:Side,private readonly left:A|null,private readonly right:B|null){}
  static of<A extends Metric<A>,B extends Metric<B>>(a:Default<A>,b:Default<B>){
    return {
      first(value:A){return new MetricFamily(a,b,0,value,null);},
      second(value:B){return new MetricFamily(a,b,1,null,value);},
    };
  }
  private lhs(){
    if(this.left===null)throw TypeError("expected first operand type");
    return this.left;
  }
  private rhs(){
    if(this.right===null)throw TypeError("expected second operand type");
    return this.right;
  }
  first(this:MetricFamily<A,B,0>){return this.lhs();}
  second(this:MetricFamily<A,B,1>){return this.rhs();}
  private wrapLeft(value:A){return new MetricFamily(this.a,this.b,this.side,value,null);}
  private wrapRight(value:B){return new MetricFamily(this.a,this.b,this.side,null,value);}
  default():MetricFamily<A,B,Side>{
    return this.side===0?this.wrapLeft(this.a.default()):this.wrapRight(this.b.default());
  }
  eq(other:MetricFamily<A,B,Side>):boolean{
    return this.side===0?this.lhs().eq(other.lhs()):this.rhs().eq(other.rhs());
  }
  lt(other:MetricFamily<A,B,Side>):boolean{
    return this.side===0?this.lhs().lt(other.lhs()):this.rhs().lt(other.rhs());
  }
  gt(other:MetricFamily<A,B,Side>):boolean{
    return this.side===0?this.lhs().gt(other.lhs()):this.rhs().gt(other.rhs());
  }
  le(other:MetricFamily<A,B,Side>):boolean{
    return this.side===0?this.lhs().le(other.lhs()):this.rhs().le(other.rhs());
  }
  ge(other:MetricFamily<A,B,Side>):boolean{
    return this.side===0?this.lhs().ge(other.lhs()):this.rhs().ge(other.rhs());
  }
  min(other:MetricFamily<A,B,Side>):MetricFamily<A,B,Side>{
    return this.side===0?this.wrapLeft(this.lhs().min(other.lhs())):this.wrapRight(this.rhs().min(other.rhs()));
  }
  max(other:MetricFamily<A,B,Side>):MetricFamily<A,B,Side>{
    return this.side===0?this.wrapLeft(this.lhs().max(other.lhs())):this.wrapRight(this.rhs().max(other.rhs()));
  }
  add(other:MetricFamily<A,B,Side>):MetricFamily<A,B,Side>{
    return this.side===0?this.wrapLeft(this.lhs().add(other.lhs())):this.wrapRight(this.rhs().add(other.rhs()));
  }
  sub(other:MetricFamily<A,B,Side>):MetricFamily<A,B,Side>{
    return this.side===0?this.wrapLeft(this.lhs().sub(other.lhs())):this.wrapRight(this.rhs().sub(other.rhs()));
  }
}
