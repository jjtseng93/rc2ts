// The hidden track_caller argument is the source position of the first
// untracked Rust caller, independent of JIT/AOT inlining and stack layout.
export class Location<Region extends string="static">{
  private constructor(private readonly path:string,private readonly row:number,private readonly col:number){}
  static caller(file:string,line:number,column:number){return new Location(file,line,column);}
  file(){return this.path;}
  line(){return this.row;}
  column(){return this.col;}
}
