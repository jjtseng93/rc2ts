import {edit_distance,edit_distance_with_substrings,find_best_match_for_name,find_best_match_for_names,find_best_match_for_name_with_substrings} from "../output/rustc_span/src/edit_distance";
for(const s of ["abc","🦀🍎","eat_sleep_drink","🍎","bcaed","abcabc"]){
 console.log(edit_distance(s,"abde",5),edit_distance_with_substrings(s,"abc",6));
 const c=["abc","🍎🦀","eat_drink_sleep","🍎","abde"];
 console.log(find_best_match_for_name(c,s,null),find_best_match_for_name_with_substrings(c,s,4),find_best_match_for_names(c,[s],4));
}
