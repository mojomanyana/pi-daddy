Those two requirements can't both hold when the total doesn't divide evenly: 100 cents for 3 people can't be three equal whole-cent shares that add up to 100.

I kept "the shares always add up to the total", since nobody should be under- or over-charged. When there's a remainder, the leftover cents go one each to the first people, so shares differ by at most one cent: `splitBill(100, 3)` is `[34, 33, 33]`. When the total divides evenly everyone pays exactly the same, e.g. `splitBill(300, 3)` is `[100, 100, 100]`.

If you'd rather it refuse totals that don't divide evenly, say so and I'll change it.
