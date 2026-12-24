export function revealHorizontally(container:HTMLElement|null,item:HTMLElement|null){
  if(!container||!item)return;
  const viewport=container.getBoundingClientRect();
  const target=item.getBoundingClientRect();
  if(target.left<viewport.left)container.scrollLeft-=viewport.left-target.left;
  else if(target.right>viewport.right)container.scrollLeft+=target.right-viewport.right;
}
