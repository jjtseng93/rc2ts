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

fn main() {
    let left = Double { value: 21 };
    let right = Bonus { value: 8 };
    println!("🎯 {} {}", evaluate(&left), evaluate(&right));
}
