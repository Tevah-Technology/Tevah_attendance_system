const {validProfilePhoto}=require('../../utils/profile-photo');
const {fail}=require('./fields');
const MAX_ASSET_PHOTOS=10;
function photos(input){
  if(!Array.isArray(input)||input.length>MAX_ASSET_PHOTOS)fail('Choose up to 10 asset photos');
  if(input.some(x=>typeof x!=='string'||!x||!validProfilePhoto(x)))fail('Invalid photo: PNG, JPEG or WebP up to 128 KB each');
  return [...new Set(input)];
}
function categoryImage(input){
  if(input==='')return '';
  if(typeof input!=='string'||!validProfilePhoto(input))fail('Invalid category image: PNG, JPEG or WebP up to 128 KB');
  return input;
}
module.exports={photos,MAX_ASSET_PHOTOS,categoryImage};
