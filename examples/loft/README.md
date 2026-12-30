# The Loft

A flat you can turn, zoom and light up. Try it with a simulated home: `npm run demo` in the root of this repository.

![The loft](https://raw.githubusercontent.com/leofleischmann/Home-Assistant-Dashboard-Studio/main/images/loft.webp)

## Make it yours

Only [`plan.ts`](plan.ts) knows the flat: walls, windows, rooms, furniture and the entities that belong to them.
Measure in centimetres, start with the outline and the inner walls, then add windows and lamps. Furniture can wait.

To get it into your Home Assistant, create a new dashboard called `loft` in the Studio, save it, and then:

```bash
npm run sync:pull
cp -r examples/loft/. dashboard/loft/
npm run sync:push
```

## How it works

| File | What it does |
| --- | --- |
| `lib/light.ts` | Works out once per lamp where its light goes. Walls stop it, doors let it through. After that a picture is just a sum, so dimming is smooth on an old wall tablet, too |
| `lib/geometry.ts` | Turns the plan into triangles, and holds the camera |
| `lib/scene.ts` | Draws it with WebGL, only while something moves |
| `lib/past.ts` | What lamps and temperatures did over the last day, and where the sun stood |
| `components/House.tsx` | Fingers: turn, zoom, tap a room |
| `components/RoomPanel.tsx` | The controls. One hook per device |
| `components/Timeline.tsx` | Drag through the last 24 hours |
