const repositoryRepository = require('../repositories/repositoryRepository');

class RepoService {
  normalizeUrl(url) {
    if (!url) return url;
    return url.trim().toLowerCase().replace(/\.git$/, '').replace(/\/$/, '');
  }

  parseRepoUrl(url) {
    const match = url.match(/github\.com\/([^/]+)\/([^/]+)/);
    if (!match) return null;
    return { owner: match[1], repo: match[2].replace(/\.git$/, '') };
  }

  async getUserRepositories(userId) {
    return repositoryRepository.findByUserId(userId);
  }

  async registerRepository(name, githubUrl, userId) {
    // Registration is local bookkeeping; no GitHub hooks or statuses are changed.
    return repositoryRepository.create(name, this.normalizeUrl(githubUrl), userId);
  }

  async deleteRepository(repoId, userId) {
    const repository = await repositoryRepository.findByIdAndUserId(repoId, userId);
    if (!repository) return null;
    return repositoryRepository.deleteByIdAndUserId(repoId, userId);
  }
}

module.exports = new RepoService();
