
      import {createInterface} from 'node:readline';
      const send=data=>console.log(JSON.stringify(data));
      let n=0,request;
      createInterface({input:process.stdin}).on('line',line=>{
        const msg=JSON.parse(line);
        if(msg.method==='extension.execute'){
          request=msg;
          send({method:'mocu.agents.run',params:{agentId:'agent',input:'hello'},id:'callback'});
        }else send({id:request.id,result:{success:true,output:[++n,msg.result.text,request.params.config.field]}});
      });
    