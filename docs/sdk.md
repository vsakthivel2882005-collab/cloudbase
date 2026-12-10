# CloudBase JavaScript SDK

A lightweight JavaScript ES module for calling CloudBase API v1.

## Import

```js
import { CloudBase } from "https://cloudbase.vsakthivel2882005.workers.dev/sdk/cloudbase.js";

const cloudbase = new CloudBase({
  url: "https://cloudbase.vsakthivel2882005.workers.dev",
  apiKey: process.env.CLOUDBASE_API_KEY
});
```

## List projects

```js
const projects = await cloudbase.listProjects();
console.log(projects);
```

## Create a project

```js
const project = await cloudbase.createProject({
  name: "Student Management App",
  description: "Manage student details and attendance"
});
console.log(project.id);
```

## Security

- Use the API key only in a trusted backend/server environment.
- Do not put a production API key in browser JavaScript, mobile app source, GitHub, or public repositories. Client-side keys can be extracted.
- Store the key in an environment variable such as CLOUDBASE_API_KEY.
- Revoke a key from the CloudBase Dashboard if it is exposed.
- The current SDK supports listing and creating projects. More resources and methods will be added later.

## API errors

Failed HTTP responses throw an Error with a numeric status property and a details object.
