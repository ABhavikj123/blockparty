export const GRID_SIZE = 50;
export const TILE_COUNT = GRID_SIZE * GRID_SIZE;

export const getTileId = (row: number, col: number) => row * GRID_SIZE + col;

export const getTileRowCol = (id: number) => ({
  row: Math.floor(id / GRID_SIZE),
  col: id % GRID_SIZE,
});
