import {JsonTimePassesEntry} from "../output/rustc_data_structures/src/profiling.display";
import {Some,None} from "../src/compat";
for(const time of [0,-0,1e-7,1e21,Infinity]){
  const entry=JsonTimePassesEntry({pass:"🦀",time,start_rss:Some(0),end_rss:None});
  console.log(entry.to_string());
}
