import {CachingSourceMapView} from "../output/rustc_span/src/caching_source_map_view";
import {SourceMap} from "../output/rustc_span/src/source_map.partial";

const sm=new SourceMap();
try{CachingSourceMapView.new(sm);}catch(e){console.log(String(e));}
const a=sm.new_source_file("首.rs","\uFEFF中🙂\r\nabc"),empty=sm.new_source_file("空",""),b=sm.new_source_file("後.rs","🦀\n");
const cache=CachingSourceMapView.new(sm);

function at(pos:number){
  const result=cache.byte_pos_to_line_and_col(pos);
  if(result===null)console.log("none");
  else{
    const [f,line,col]=result;
    console.log(f===a?"a":f===b?"b":"other",String(line),String(col));
  }
}
function span(lo:number,hi:number){
  const result=cache.span_data_to_lines_and_cols({lo,hi});
  if(result===null)console.log("none");
  else{
    const [f,l,c,h,d]=result;
    console.log(f===a?"a":f===b?"b":"other",String(l),String(c),String(h),String(d));
  }
}
at(0);
at(7);
span(0,7);
span(3,9);
span(8,a.end_position());
at(a.end_position());
at(empty.start_pos);
at(b.start_pos+4);
at(b.end_position());
span(0,b.start_pos);
span(b.start_pos,b.end_position());
span(empty.start_pos,empty.start_pos);
at(b.end_position()+1);
const next=sm.new_source_file("附.rs","é\n\n.");
span(next.start_pos,next.end_position());
span(0,0);
