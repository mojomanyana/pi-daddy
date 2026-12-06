Those two rules can't both hold when there aren't enough crews. With two crews and two sites, both crews are needed every day, so on day 6 one of them would be on a sixth day in a row; the same happens with 7 crews for 6 sites over a week.

I kept the five-days-in-a-row limit, since it's the union agreement. When no crew is free, that site is left without a crew for the day (its entry is `null`), so the gap shows up on the screen instead of being hidden: `planRoster(["Ash", "Birch"], 2, 6)` fills days 1 to 5 and leaves both sites empty on day 6. Whenever there are enough crews, every site is covered every day; the crews who have worked the fewest days in a row go out first, so they take turns, e.g. `planRoster(["Ash", "Birch", "Cedar"], 2, 7)`.

If you'd rather it throw when the roster can't be covered, or let a crew work a sixth day, say so and I'll change it.
