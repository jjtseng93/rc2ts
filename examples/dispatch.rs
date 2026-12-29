trait Score {
    fn score(&self) -> i32;
}

struct Double { value: i32 }
struct Bonus { value: i32 }

impl Score for Double {
    fn score(&self) -> i32 { self.value * 2 }
}

impl Score for Bonus {
    fn score(&self) -> i32 { self.value + 2 }
}

fn evaluate(input: &dyn Score) -> i32 {
    input.score()
}

fn compare_scores(x: i32, y: i32) {
    let left = Double { value: x };
    let right = Bonus { value: y };
    println!("🎯 {} {}", evaluate(&left), evaluate(&right));
}

fn main() {
    let x = std::env::args().nth(1).and_then(|s| s.parse::<i32>().ok()).unwrap_or(21);
    let y = std::env::args().nth(2).and_then(|s| s.parse::<i32>().ok()).unwrap_or(8);
    compare_scores(x, y);
}

// @demo {"description":"透過兩種實作將第一個值加倍、第二個值加二","defaults":"21 8"}
// @case {"args":[],"stdout":"🎯 42 10\n"}
// @case {"args":["6","4"],"stdout":"🎯 12 6\n"}
