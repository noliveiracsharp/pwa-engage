import ts from 'typescript';import {readFileSync,readdirSync,statSync} from 'node:fs';import {it,expect} from 'vitest';
it('src não executa leituras diretas nem select implícito/com asterisco',()=>{
 const problemas:string[]=[];function walk(dir:string){for(const f of readdirSync(dir)){const p=dir+'/'+f;if(statSync(p).isDirectory())walk(p);else if(/\.tsx?$/.test(p)&&!p.includes('.test.')&&!p.includes('routeTree')&&!p.startsWith('src/integrations/')){const s=readFileSync(p,'utf8'),sf=ts.createSourceFile(p,s,ts.ScriptTarget.Latest,true);function visit(n:ts.Node){if(ts.isCallExpression(n)&&ts.isPropertyAccessExpression(n.expression)&&n.expression.name.text==='select'){
 const e=n.expression.expression;const text=e.getText(sf);const line=sf.getLineAndCharacterOfPosition(n.getStart(sf)).line+1;
 if(!n.arguments.length&&!/target$/.test(text))problemas.push(`${p}:${line} select implícito`);
 if(n.arguments.some(a=>ts.isStringLiteral(a)&&a.text.includes('*')))problemas.push(`${p}:${line} asterisco`);
 let base:ts.Expression=e;while(ts.isAsExpression(base)||ts.isParenthesizedExpression(base))base=base.expression;
 if(ts.isCallExpression(base)&&ts.isPropertyAccessExpression(base.expression)&&base.expression.name.text==='from')problemas.push(`${p}:${line} leitura direta`);
 }ts.forEachChild(n,visit)}visit(sf)}}}walk('src');expect(problemas).toEqual([]);
});
