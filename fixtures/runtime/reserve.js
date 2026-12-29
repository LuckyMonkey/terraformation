// Fixture: a stock reservation. The shelf marked "far" is out of reach on the first two tries.
let tries = 0;
export const handler = async event => {
  if (event.shelf === 'far' && ++tries <= 2) throw Object.assign(new Error('the shelf is out of reach'), { name: 'OutOfReach' });
  if (event.shelf === 'gone') throw Object.assign(new Error('nothing on the shelf'), { name: 'ShelfEmpty' });
  return { reserved: event.quantity <= 5, shelf: event.shelf };
};
