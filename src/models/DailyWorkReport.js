const mongoose = require('mongoose');
const schema = new mongoose.Schema({
 employeeId:{type:String,required:true}, date:{type:String,required:true},
 completed:{type:String,required:true,maxlength:5000}, pending:{type:String,default:'',maxlength:2000},
 submittedBy:{type:String,required:true}, submittedAt:{type:Date,required:true},
 reviewStatus:{type:String,enum:['SUBMITTED','REVIEWED','REVISION_REQUIRED'],default:'SUBMITTED'},
 reviewComments:{type:String,default:'',maxlength:2000}, reviewedBy:String, reviewedAt:Date,
 reviewHistory:[{actorId:String,at:Date,status:String,comments:String}],
 history:[{actorId:String,at:Date,reason:String,completed:String,pending:String}]
},{timestamps:true});
schema.index({employeeId:1,date:1},{unique:true});
schema.index({date:1,employeeId:1});
module.exports=mongoose.model('DailyWorkReport',schema);
