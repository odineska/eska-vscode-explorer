import {test} from "node:test";import assert from "node:assert/strict";
import {isDrawingBookRequest,drawingsPreview} from "../out/spreadsheet-drawings-model.js";
const source={pictures:[{key:"p",spec:{kind:"empty"}}],drawings:[{key:"d",kind:"Picture",formatIndex:1,beginRow:1,beginRowOffset:0,endRow:2,endRowOffset:0,beginColumn:0,beginColumnOffset:0,endColumn:3,endColumnOffset:0,autoSize:false,pictureSize:"Proportionally",picture:{key:"p"},names:["Печать"]}]};
test("drawings reject bad key, dimensions, unsupported type and image input",()=>{
 assert.ok(isDrawingBookRequest(source));
 assert.equal(isDrawingBookRequest({...source,drawings:[{...source.drawings[0],endColumn:0}]}),false);
 assert.equal(isDrawingBookRequest({...source,drawings:[{...source.drawings[0],picture:{key:"missing"}}]}),false);
 assert.equal(isDrawingBookRequest({...source,pictures:[{key:"p",spec:{kind:"png",base64:"bad"}}]}),false);
});
test("drawing draft has only reviewed picture/drawing identities and leaves layout unchanged",()=>{
 const layout={drawings:[],pictures:[],drawingCount:0,pictureCount:0};
 assert.equal(drawingsPreview(layout,source,{drawingIds:{d:1},pictureIds:{}}),undefined);
 const draft=drawingsPreview(layout,source,{drawingIds:{d:4},pictureIds:{p:2}});
 assert.equal(draft.drawings[0].id,4);assert.equal(draft.drawings[0].pictureIndex,2);assert.deepEqual(draft.drawings[0].names,["Печать"]);
 assert.equal(draft.pictures[0].placeholder,true);assert.equal(layout.drawings.length,0);
});
